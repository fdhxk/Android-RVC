"""
RVC简化版推理脚本（翻唱专用）
只保留翻唱功能，去除训练和实时变声相关代码
"""

import os
import sys
import logging
import traceback
from pathlib import Path

import numpy as np
import torch
import soundfile as sf
from scipy.io import wavfile

# 设置日志
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# 添加当前目录到路径
current_dir = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, current_dir)

# 导入RVC核心模块
from infer.lib.audio import load_audio
from infer.lib.infer_pack.models import (
    SynthesizerTrnMs256NSFsid,
    SynthesizerTrnMs256NSFsid_nono,
    SynthesizerTrnMs768NSFsid,
    SynthesizerTrnMs768NSFsid_nono,
)
from infer.modules.vc.pipeline import Pipeline
from infer.modules.vc.utils import get_index_path_from_model
from infer.lib.jit.get_hubert import get_hubert_model

from rvc_errors import STAGE_LABELS, RvcError, classify_inference_error


class RVCInference:
    """RVC推理类，封装翻唱功能"""
    
    def __init__(self, models_dir="models", device=None, use_onnx=None):
        """
        初始化RVC推理器
        
        Args:
            models_dir: 模型存放目录
            device: 计算设备（cpu/cuda/mps）
            use_onnx: 是否用 ONNX Runtime（XNNPACK EP）加速推理
                      None=自动（检测到 assets/hubert/hubert_layer9.onnx 则启用），
                      True=强制启用，False=关闭
        """
        self.models_dir = Path(models_dir)
        self.models_dir.mkdir(exist_ok=True)
        
        # 供pipeline使用：rmvpe音高提取会读 rmvpe_root 环境变量
        os.environ.setdefault("rmvpe_root", os.path.join(current_dir, "assets", "rmvpe"))
        
        # 设置设备
        if use_onnx is None:
            # 自动检测：存在 HuBERT ONNX 模型则启用加速
            use_onnx = os.path.exists(
                os.path.join(current_dir, "assets", "hubert", "hubert_layer9.onnx")
            )
        self.use_onnx = use_onnx
        
        if self.use_onnx:
            # ONNX 模式：由 onnxruntime（XNNPACK EP）加速，强制 CPU
            self.device = "cpu"
            self.is_half = False
        elif device:
            self.device = device
        elif torch.cuda.is_available():
            self.device = "cuda:0"
        elif hasattr(torch.backends, 'mps') and torch.backends.mps.is_available():
            self.device = "mps"
        else:
            self.device = "cpu"
        
        self.is_half = self.device.startswith("cuda")
        self.net_g = None
        self.pipeline = None
        self.hubert_model = None
        self.tgt_sr = None
        self.version = None
        self.if_f0 = None
        self.cpt = None
        self.current_model_path = None  # 跟踪当前加载的模型路径
        
        logger.info(f"RVC推理器初始化完成，设备: {self.device}，ONNX加速: {self.use_onnx}")
    
    def load_model(self, model_path):
        """
        加载RVC模型

        Args:
            model_path: 模型文件路径（.pth格式）

        Raises:
            RvcError: 文件损坏、不是 RVC 模型、或结构与当前版本不兼容
        """
        # 如果是同一个模型，跳过重新加载
        if self.current_model_path == model_path and self.net_g is not None:
            logger.info(f"模型已加载，跳过: {model_path}")
            return

        logger.info(f"加载模型: {model_path}")
        # 先清掉缓存标记：即使加载失败，下次请求也会重新尝试，
        # 而不会因为路径相同就沿用上一个模型的音色
        self.current_model_path = None
        self.pipeline = None

        cpt = self._read_cpt(model_path)

        try:
            tgt_sr = cpt["config"][-1]
            # 用权重里的说话人 embedding 修正配置
            cpt["config"][-3] = cpt["weight"]["emb_g.weight"].shape[0]
            if_f0 = cpt.get("f0", 1)
            version = cpt.get("version", "v1")
        except Exception as e:
            raise RvcError(
                'model',
                f'模型配置损坏，无法读取采样率/说话人数：{type(e).__name__}: {e}',
            ) from e

        net_g = None

        # ONNX 加速模式：用 onnxruntime 替换 PyTorch Synthesizer
        if self.use_onnx:
            from onnx_engine import OnnxSynthesizerWrapper
            onnx_path = os.path.join(
                os.path.dirname(model_path), Path(model_path).stem + ".onnx"
            )
            if os.path.exists(onnx_path):
                try:
                    net_g = OnnxSynthesizerWrapper(
                        onnx_path, threads=os.cpu_count() or 4
                    )
                except Exception as e:
                    raise RvcError(
                        'model',
                        f'ONNX 模型加载失败：{os.path.basename(onnx_path)}'
                        f'（{type(e).__name__}: {e}）',
                    ) from e
                logger.info("Synthesizer 使用 ONNX Runtime 加速")
            else:
                logger.warning(f"未找到 ONNX 模型: {onnx_path}，回退到 PyTorch 推理")

        # 根据版本选择模型类
        if net_g is None:
            synthesizer_class = {
                ("v1", 1): SynthesizerTrnMs256NSFsid,
                ("v1", 0): SynthesizerTrnMs256NSFsid_nono,
                ("v2", 1): SynthesizerTrnMs768NSFsid,
                ("v2", 0): SynthesizerTrnMs768NSFsid_nono,
            }
            model_class = synthesizer_class.get(
                (version, if_f0), SynthesizerTrnMs256NSFsid
            )
            try:
                net_g = model_class(*cpt["config"], is_half=self.is_half)
                del net_g.enc_q
                net_g.load_state_dict(cpt["weight"], strict=False)
                net_g.eval().to(self.device)
                if self.is_half:
                    net_g = net_g.half()
                else:
                    net_g = net_g.float()
            except Exception as e:
                raise RvcError(
                    'model',
                    '模型加载失败：模型结构与当前 RVC 版本不兼容或文件已损坏'
                    f'（{type(e).__name__}: {e}）',
                ) from e

        try:
            pipeline = Pipeline(tgt_sr, self._get_config())
        except Exception as e:
            raise RvcError(
                'inference', f'推理管线初始化失败：{type(e).__name__}: {e}'
            ) from e

        # 全部成功后才提交状态，避免失败时留下半截状态
        self.cpt = cpt
        self.tgt_sr = tgt_sr
        self.if_f0 = if_f0
        self.version = version
        self.net_g = net_g
        self.pipeline = pipeline
        self.current_model_path = model_path

        logger.info(f"模型加载完成，版本: {version}，采样率: {tgt_sr}")

    def _read_cpt(self, model_path):
        """读取 .pth 并校验它是不是 RVC 模型"""
        try:
            cpt = torch.load(model_path, map_location="cpu")
        except Exception as e:
            raise RvcError(
                'model', f'模型文件损坏或格式不支持：{type(e).__name__}: {e}'
            ) from e

        if not isinstance(cpt, dict) or 'config' not in cpt or 'weight' not in cpt:
            raise RvcError(
                'model',
                '这不是 RVC 模型：文件里缺少 config/weight 字段，'
                '请使用 RVC 训练导出的 .pth',
            )
        return cpt

    def probe_model(self, model_path):
        """读取模型信息（不加载权重到内存），失败抛 RvcError"""
        cpt = self._read_cpt(model_path)
        try:
            return {
                "version": cpt.get("version", "v1"),
                "f0": cpt.get("f0", 1),
                "sample_rate": cpt["config"][-1],
                "speakers": cpt["weight"]["emb_g.weight"].shape[0],
            }
        except Exception as e:
            raise RvcError(
                'model',
                f'模型配置损坏，无法读取采样率/说话人数：{type(e).__name__}: {e}',
            ) from e

    def _get_config(self):
        """获取配置对象"""
        class Config:
            def __init__(self, device, is_half):
                self.device = device
                self.is_half = is_half
                # 显存充足配置：x_pad=3, x_query=10, x_center=60, x_max=65
                # 内存受限配置：x_pad=1, x_query=6, x_center=38, x_max=41
                if is_half:
                    self.x_pad, self.x_query, self.x_center, self.x_max = 3, 10, 60, 65
                else:
                    self.x_pad, self.x_query, self.x_center, self.x_max = 1, 6, 38, 41
        
        return Config(self.device, self.is_half)
    
    def load_hubert(self):
        """加载HuBERT模型"""
        if self.hubert_model is not None:
            return
        
        if self.use_onnx:
            from onnx_engine import OnnxHubertWrapper
            onnx_dir = os.path.join(current_dir, "assets", "hubert")
            if os.path.exists(os.path.join(onnx_dir, "hubert_layer9.onnx")):
                self.hubert_model = OnnxHubertWrapper(
                    onnx_dir, threads=os.cpu_count() or 4
                )
                logger.info("HuBERT 使用 ONNX Runtime 加速")
                return
            logger.warning("未找到 HuBERT ONNX 模型，回退到 PyTorch 推理")
        
        hubert_path = os.path.join(current_dir, "assets", "hubert", "hubert_base.pt")
        if not os.path.exists(hubert_path):
            raise FileNotFoundError(f"HuBERT模型不存在: {hubert_path}")
        
        logger.info("加载HuBERT模型...")
        # 必须用官方get_hubert_model()加载：hubert_base.pt是fairseq checkpoint，
        # torch.load拿到的是dict，无法直接.to()；get_hubert_model内部会用
        # load_model_ensemble_and_task还原成真正的模型对象
        self.hubert_model = get_hubert_model(hubert_path, torch.device(self.device))
        if self.is_half:
            self.hubert_model = self.hubert_model.half()
        else:
            self.hubert_model = self.hubert_model.float()
        self.hubert_model.eval()
        logger.info("HuBERT模型加载完成")
    
    def convert(self, input_path, output_path, f0_up_key=0, f0_method="harvest",
                index_path=None, index_rate=0.66, filter_radius=3,
                resample_sr=0, rms_mix_rate=1, protect=0.33):
        """
        执行语音转换（翻唱）

        Args:
            input_path: 输入音频路径
            output_path: 输出音频路径
            f0_up_key: 变调（半音）
            f0_method: 音高提取方法（harvest/pm/crepe）
            index_path: FAISS索引路径
            index_rate: 索引匹配率
            filter_radius: 滤波半径
            resample_sr: 重采样率
            rms_mix_rate: RMS混合率
            protect: 保护参数

        Returns:
            True

        Raises:
            RvcError: 失败时带 stage（audio/model/index/asset/inference/output）
        """
        if self.net_g is None:
            raise RvcError('model', '尚未加载模型，请重新选择模型后再试')

        # 加载HuBERT
        try:
            self.load_hubert()
        except FileNotFoundError as e:
            raise RvcError(
                'asset',
                '缺少 HuBERT 模型：请放入 assets/hubert/hubert_base.pt，'
                '或用 PC 端 export_onnx.py 导出 ONNX 版',
                detail=str(e),
            ) from e
        except Exception as e:
            raise RvcError(
                'asset', f'HuBERT 模型加载失败：{type(e).__name__}: {e}'
            ) from e

        # 加载音频
        logger.info(f"加载音频: {input_path}")
        try:
            audio = load_audio(input_path, 16000)
        except Exception as e:
            raise RvcError(
                'audio',
                '音频无法解码：文件可能已损坏或格式不受支持'
                '（可先转成 wav/mp3 再试）',
                detail=f'{type(e).__name__}: {e}',
            ) from e

        if audio is None or audio.size == 0:
            raise RvcError('audio', '音频里没有可用的声音数据（可能没有音频轨道）')
        if len(audio) < 4800:
            raise RvcError('audio', '音频太短（不足 0.3 秒），无法提取音高')

        peak = float(np.abs(audio).max())
        if peak < 1e-3:
            logger.warning("音频几乎是静音，转换结果可能无声")
        audio_max = peak / 0.95
        if audio_max > 1:
            audio = audio / audio_max

        # 索引校验（pipeline 内部会吞掉索引读取错误，这里提前给出明确原因）
        if index_path is None or index_path == "":
            index_path = ""
        elif not os.path.exists(index_path):
            logger.warning(f"索引文件不存在: {index_path}")
            index_path = ""
        else:
            self._check_index(index_path)

        # 执行转换
        logger.info("开始语音转换...")
        times = [0, 0, 0]
        try:
            audio_opt = self.pipeline.pipeline(
                self.hubert_model,
                self.net_g,
                0,  # sid
                audio,
                input_path,
                times,
                f0_up_key,
                f0_method,
                index_path,
                index_rate,
                self.if_f0,
                filter_radius,
                self.tgt_sr,
                resample_sr,
                rms_mix_rate,
                self.version,
                protect,
                None,  # f0_file
            )
        except Exception as e:
            stage, message = classify_inference_error(e)
            if stage == 'index':
                message = (message + f'（当前索引: {os.path.basename(index_path)}）')
            raise RvcError(stage, message, detail=traceback.format_exc()) from e

        if audio_opt is None or len(audio_opt) == 0:
            raise RvcError(
                'inference',
                '推理没有产出音频：音频可能过短或音高提取失败，'
                '请换一段人声清晰的音频再试',
            )

        # 确定输出采样率
        if self.tgt_sr != resample_sr >= 16000:
            tgt_sr = resample_sr
        else:
            tgt_sr = self.tgt_sr

        # 保存音频
        logger.info(f"保存音频: {output_path}")
        try:
            wavfile.write(output_path, tgt_sr, audio_opt)
        except Exception as e:
            raise RvcError(
                'output',
                f'结果文件写入失败：磁盘空间可能不足（{type(e).__name__}: {e}）',
            ) from e

        logger.info(
            "转换完成，耗时: npy=%.2fs, f0=%.2fs, infer=%.2fs",
            times[0], times[1], times[2],
        )
        return True

    def _check_index(self, index_path):
        """校验索引能否读取、维度是否与模型版本匹配"""
        expect = 256 if self.version == 'v1' else 768
        try:
            import faiss
            index = faiss.read_index(index_path)
        except ImportError as e:
            raise RvcError(
                'asset', '运行环境缺少 faiss，无法使用索引', detail=str(e)
            ) from e
        except Exception as e:
            raise RvcError(
                'index',
                f'索引文件损坏或无法读取：{os.path.basename(index_path)}'
                f'（{type(e).__name__}: {e}）',
            ) from e

        if index.d != expect:
            raise RvcError(
                'index',
                f'索引与模型不匹配：索引维度 {index.d}，'
                f'{self.version} 模型需要 {expect} 维，'
                '请换用与模型配套的 .index 文件',
            )

    def list_models(self):
        """列出所有可用模型"""
        models = []
        for f in self.models_dir.glob("*.pth"):
            onnx_path = f.with_suffix(".onnx")
            models.append({
                "name": f.stem,
                "path": str(f),
                "size": f.stat().st_size,
                "has_onnx": onnx_path.exists()
            })
        models.sort(key=lambda m: m["name"].lower())
        return models
    
    def get_model_info(self, model_path):
        """获取模型信息（兼容旧接口：失败返回 None）"""
        try:
            return self.probe_model(model_path)
        except RvcError as e:
            logger.error(f"获取模型信息失败: {e.message}")
            return None

# 全局推理器实例
_inference = None


def get_inference(models_dir="models"):
    """获取全局推理器实例"""
    global _inference
    if _inference is None:
        _inference = RVCInference(models_dir)
    return _inference


if __name__ == "__main__":
    # 命令行测试
    import argparse
    
    parser = argparse.ArgumentParser(description="RVC翻唱工具")
    parser.add_argument("--model", required=True, help="模型路径")
    parser.add_argument("--input", required=True, help="输入音频路径")
    parser.add_argument("--output", required=True, help="输出音频路径")
    parser.add_argument("--key", type=int, default=0, help="变调（半音）")
    parser.add_argument("--method", default="harvest", help="音高提取方法")
    parser.add_argument("--index", default="", help="索引文件路径")
    
    args = parser.parse_args()
    
    inference = RVCInference()
    try:
        inference.load_model(args.model)
        inference.convert(
            args.input,
            args.output,
            f0_up_key=args.key,
            f0_method=args.method,
            index_path=args.index
        )
    except RvcError as e:
        label = STAGE_LABELS.get(e.stage, e.stage)
        print(f"转换失败（{label}）：{e.message}")
        if e.detail:
            print(f"详细: {e.detail}")
        sys.exit(1)

    print("转换完成！")
