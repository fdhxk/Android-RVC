# -*- coding: utf-8 -*-
"""
转换失败的结构化错误

只依赖标准库，方便在 PC 上直接单测（不需要 torch / faiss）。

stage 取值:
    audio     音频本身的问题（解码失败、空音频、太短）
    model     模型文件的问题（损坏、不是 RVC 模型、结构不兼容）
    index     FAISS 索引的问题（损坏、与模型维度不匹配）
    asset     运行环境缺文件（HuBERT / ONNX 模型）
    inference 推理过程出错（内存不足、音高提取失败等）
    output    结果文件写入失败
    server    未预料的服务器内部错误
"""

import os
import re

STAGE_LABELS = {
    'audio': '音频',
    'model': '模型',
    'index': '索引',
    'asset': '运行环境',
    'inference': '推理',
    'output': '输出',
    'server': '服务器',
}


def shorten(text, limit=500):
    """把异常文本压成单行并截断，避免把整段 traceback 甩到手机上"""
    if text is None:
        return None
    text = str(text).strip().replace('\r', ' ')
    text = re.sub(r'\n+', ' | ', text)
    if len(text) > limit:
        text = text[:limit - 3] + '...'
    return text


class RvcError(RuntimeError):
    """带分类的转换错误，message 可直接展示给用户"""

    def __init__(self, stage, message, detail=None):
        self.stage = stage
        self.message = message
        self.detail = shorten(detail)
        super().__init__(message)

    def __str__(self):
        return self.message


def sanitize_model_filename(filename):
    """把上传的文件名变成安全的模型名，保留中文

    规则: 取 basename -> 扩展名之前的部分把 [^\\w\\-] 逐字替换为 '_'
          -> 合并连续 '_' -> 去掉首尾 '_' -> 强制补 .pth
    结果一定满足 server 端的 ^[\\w\\-]+$ 校验。
    """
    name = os.path.basename(str(filename).replace('\\', '/'))
    stem, _ext = os.path.splitext(name)
    if stem.startswith('.'):
        # 隐藏文件名（或用户只传了 ".pth"），没有可用名字
        stem = ''
    stem = re.sub(r'[^\w\-]', '_', stem)
    stem = re.sub(r'_+', '_', stem).strip('_')
    if not stem:
        stem = 'model'
    return stem[:80] + '.pth'


def classify_inference_error(exc):
    """把 pipeline 抛出的异常归类成 (stage, 中文消息)"""
    text = ('%s: %s' % (type(exc).__name__, exc)).lower()

    if ('out of memory' in text or 'bad_alloc' in text
            or 'cannot allocate' in text or '内存不足' in text):
        return 'inference', '内存不足，推理被中断：请缩短音频、关闭后台应用后重试'

    if "should be equal to 'd'" in text or 'faiss' in text:
        return 'index', '索引与模型维度不匹配：请换用与该模型配套的 .index 文件'

    return 'inference', '推理失败：%s: %s' % (type(exc).__name__, exc)
