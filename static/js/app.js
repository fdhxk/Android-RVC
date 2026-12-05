/**
 * RVC翻唱工具 - 前端JavaScript
 */

// API基础URL
const API_BASE = '';

// DOM元素
const elements = {
    // 状态
    statusDot: document.querySelector('.status-dot'),
    statusText: document.querySelector('.status-text'),
    
    // 模型
    modelSelect: document.getElementById('modelSelect'),
    modelPicker: document.getElementById('modelPicker'),
    modelTrigger: document.getElementById('modelTrigger'),
    modelTriggerText: document.getElementById('modelTriggerText'),
    modelTriggerOnnx: document.getElementById('modelTriggerOnnx'),
    modelPanel: document.getElementById('modelPanel'),
    modelList: document.getElementById('modelList'),
    modelEmpty: document.getElementById('modelEmpty'),
    refreshModels: document.getElementById('refreshModels'),
    modelInfo: document.getElementById('modelInfo'),
    modelVersion: document.getElementById('modelVersion'),
    modelSampleRate: document.getElementById('modelSampleRate'),
    
    // 模型上传
    uploadArea: document.getElementById('uploadArea'),
    modelFile: document.getElementById('modelFile'),
    uploadProgress: document.getElementById('uploadProgress'),
    progressFill: document.getElementById('progressFill'),
    progressText: document.getElementById('progressText'),
    
    // 音频
    audioUpload: document.getElementById('audioUpload'),
    audioFile: document.getElementById('audioFile'),
    audioPreview: document.getElementById('audioPreview'),
    audioName: document.getElementById('audioName'),
    audioSize: document.getElementById('audioSize'),
    audioPlayer: document.getElementById('audioPlayer'),
    clearAudio: document.getElementById('clearAudio'),
    
    // 参数
    f0UpKey: document.getElementById('f0UpKey'),
    f0UpKeyValue: document.getElementById('f0UpKeyValue'),
    f0Method: document.getElementById('f0Method'),
    f0MethodHelp: document.getElementById('f0MethodHelp'),
    f0MethodHelpPanel: document.getElementById('f0MethodHelpPanel'),
    indexRate: document.getElementById('indexRate'),
    indexRateValue: document.getElementById('indexRateValue'),
    filterRadius: document.getElementById('filterRadius'),
    filterRadiusValue: document.getElementById('filterRadiusValue'),
    rmsMixRate: document.getElementById('rmsMixRate'),
    rmsMixRateValue: document.getElementById('rmsMixRateValue'),
    protect: document.getElementById('protect'),
    protectValue: document.getElementById('protectValue'),
    
    // 操作
    convertBtn: document.getElementById('convertBtn'),
    
    // 结果
    resultSection: document.getElementById('resultSection'),
    resultStatus: document.getElementById('resultStatus'),
    resultTime: document.getElementById('resultTime'),
    resultError: document.getElementById('resultError'),
    resultPlayer: document.getElementById('resultPlayer'),
    downloadBtn: document.getElementById('downloadBtn'),
    convertAgain: document.getElementById('convertAgain'),
    
    // 加载
    loadingOverlay: document.getElementById('loadingOverlay'),
    loadingText: document.getElementById('loadingText'),
    
    // 消息
    toastContainer: document.getElementById('toastContainer')
};

// 失败类别（与后端 rvc_errors.STAGE_LABELS 保持一致）
const STAGE_LABELS = {
    audio: '音频',
    model: '模型',
    index: '索引',
    asset: '运行环境',
    inference: '推理',
    output: '输出',
    server: '服务器',
    param: '参数'
};

// 状态
let state = {
    selectedModel: '',
    selectedAudio: null,
    currentOutputFile: '',
    isConverting: false
};

/**
 * 初始化应用
 */
function init() {
    setupEventListeners();
    checkServerStatus();
    loadModels();
}

/**
 * 设置事件监听器
 */
function setupEventListeners() {
    // 模型选择
    elements.modelSelect.addEventListener('change', handleModelSelect);
    elements.refreshModels.addEventListener('click', loadModels);

    // 自定义模型下拉
    elements.modelTrigger.addEventListener('click', (e) => {
        e.preventDefault();
        if (elements.modelPanel.hidden) {
            openModelPanel();
        } else {
            closeModelPanel();
        }
    });
    elements.modelList.addEventListener('click', handleModelListClick);
    document.addEventListener('click', (e) => {
        if (!elements.modelPicker.contains(e.target)) {
            closeModelPanel();
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !elements.modelPanel.hidden) {
            closeModelPanel();
            elements.modelTrigger.focus();
        }
    });
    
    // 模型上传
    elements.uploadArea.addEventListener('click', () => elements.modelFile.click());
    elements.uploadArea.addEventListener('dragover', handleDragOver);
    elements.uploadArea.addEventListener('dragleave', handleDragLeave);
    elements.uploadArea.addEventListener('drop', handleModelDrop);
    elements.modelFile.addEventListener('change', handleModelUpload);
    
    // 音频上传
    elements.audioUpload.addEventListener('click', () => elements.audioFile.click());
    elements.audioUpload.addEventListener('dragover', handleDragOver);
    elements.audioUpload.addEventListener('dragleave', handleDragLeave);
    elements.audioUpload.addEventListener('drop', handleAudioDrop);
    elements.audioFile.addEventListener('change', handleAudioUpload);
    elements.clearAudio.addEventListener('click', clearAudio);
    
    // 参数滑块
    elements.f0UpKey.addEventListener('input', (e) => {
        elements.f0UpKeyValue.textContent = e.target.value;
    });
    elements.indexRate.addEventListener('input', (e) => {
        elements.indexRateValue.textContent = e.target.value;
    });
    elements.filterRadius.addEventListener('input', (e) => {
        elements.filterRadiusValue.textContent = e.target.value;
    });
    elements.rmsMixRate.addEventListener('input', (e) => {
        elements.rmsMixRateValue.textContent = e.target.value;
    });
    elements.protect.addEventListener('input', (e) => {
        elements.protectValue.textContent = e.target.value;
    });
    
    // 音高提取方法：分段控件与隐藏的下拉框同步
    const methodSegs = Array.from(document.querySelectorAll('#f0MethodGroup .seg'));
    const syncMethodSegs = () => {
        methodSegs.forEach((seg) => {
            const active = seg.dataset.value === elements.f0Method.value;
            seg.classList.toggle('is-active', active);
            seg.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    };
    methodSegs.forEach((seg) => {
        seg.addEventListener('click', () => {
            elements.f0Method.value = seg.dataset.value;
            syncMethodSegs();
        });
    });
    syncMethodSegs();

    // 音高提取方法说明
    if (elements.f0MethodHelp && elements.f0MethodHelpPanel) {
        elements.f0MethodHelp.addEventListener('click', (e) => {
            e.preventDefault();
            const willOpen = elements.f0MethodHelpPanel.hidden;
            elements.f0MethodHelpPanel.hidden = !willOpen;
            elements.f0MethodHelp.setAttribute('aria-expanded', String(willOpen));
            elements.f0MethodHelp.classList.toggle('is-open', willOpen);
        });
    }
    
    // 转换按钮
    elements.convertBtn.addEventListener('click', startConvert);
    
    // 结果操作
    elements.downloadBtn.addEventListener('click', downloadResult);
    elements.convertAgain.addEventListener('click', resetForm);
}

/**
 * 检查服务器状态
 */
async function checkServerStatus() {
    try {
        const response = await fetch(`${API_BASE}/api/status`);
        const data = await response.json();
        
        if (data.success) {
            updateStatus('connected', `已连接 (${data.device})`);
        } else {
            updateStatus('error', '连接失败');
        }
    } catch (error) {
        updateStatus('error', '无法连接服务器');
        console.error('检查服务器状态失败:', error);
    }
}

/**
 * 更新连接状态
 */
function updateStatus(status, text) {
    elements.statusDot.className = 'status-dot';
    if (status === 'connected') {
        elements.statusDot.classList.add('connected');
    } else if (status === 'error') {
        elements.statusDot.classList.add('error');
    }
    elements.statusText.textContent = text;
}

/**
 * 加载模型列表
 */
async function loadModels() {
    try {
        const response = await fetch(`${API_BASE}/api/models`);
        const data = await response.json();
        
        if (data.success) {
            renderModels(data.models);
        } else {
            showToast('加载模型失败: ' + data.error, 'error');
        }
    } catch (error) {
        showToast('加载模型列表失败', 'error');
        console.error('加载模型列表失败:', error);
    }
}

/**
 * 渲染模型列表
 */
function renderModels(models) {
    // 隐藏的原生 select 只用来保存当前选中值（保持原有逻辑可用）
    const previous = elements.modelSelect.value;
    elements.modelSelect.innerHTML = '<option value="">-- 请选择模型 --</option>';

    models.forEach(model => {
        const option = document.createElement('option');
        option.value = model.name;
        option.textContent = model.name;
        elements.modelSelect.appendChild(option);
    });

    if (previous) {
        elements.modelSelect.value = previous;
        if (elements.modelSelect.value !== previous) {
            elements.modelSelect.value = '';
        }
    }

    // 自定义下拉列表
    elements.modelList.innerHTML = '';
    models.forEach((model) => {
        const item = document.createElement('li');
        item.className = 'model-option';
        item.dataset.name = model.name;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', 'false');

        const main = document.createElement('button');
        main.type = 'button';
        main.className = 'model-option-main';
        main.dataset.name = model.name;

        const name = document.createElement('span');
        name.className = 'model-option-name';
        name.textContent = model.name;
        main.appendChild(name);

        if (model.has_onnx) {
            const chip = document.createElement('span');
            chip.className = 'onnx-chip';
            chip.textContent = 'onnx';
            main.appendChild(chip);
        }

        const size = document.createElement('span');
        size.className = 'model-option-size';
        size.textContent = formatFileSize(model.size);
        main.appendChild(size);

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'model-del';
        del.dataset.name = model.name;
        del.setAttribute('aria-label', `删除模型 ${model.name}`);
        del.title = '删除模型（同时删除 onnx 与 index）';
        del.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg>';

        const confirm = document.createElement('span');
        confirm.className = 'model-confirm';
        confirm.innerHTML = '<button type="button" class="model-confirm-yes">删除</button><button type="button" class="model-confirm-no">取消</button>';

        item.appendChild(main);
        item.appendChild(del);
        item.appendChild(confirm);
        elements.modelList.appendChild(item);
    });

    elements.modelEmpty.hidden = models.length > 0;
    syncModelTrigger();
    markSelectedModel();
}

/**
 * 打开模型下拉面板
 */
function openModelPanel() {
    if (!elements.modelPanel.hidden) return;
    elements.modelPanel.hidden = false;
    elements.modelPicker.classList.add('is-open');
    elements.modelTrigger.setAttribute('aria-expanded', 'true');
    markSelectedModel();
}

/**
 * 关闭模型下拉面板
 */
function closeModelPanel() {
    if (elements.modelPanel.hidden) return;
    elements.modelPanel.hidden = true;
    elements.modelPicker.classList.remove('is-open');
    elements.modelTrigger.setAttribute('aria-expanded', 'false');
    elements.modelList.querySelectorAll('.model-option.is-confirming').forEach((item) => {
        item.classList.remove('is-confirming');
    });
}

/**
 * 同步触发按钮上的名称与 onnx 标记
 */
function syncModelTrigger() {
    const name = elements.modelSelect.value;
    let hasOnnx = false;

    elements.modelList.querySelectorAll('.model-option').forEach((item) => {
        if (item.dataset.name === name) {
            hasOnnx = !!item.querySelector('.onnx-chip');
        }
    });

    elements.modelTriggerText.textContent = name || '-- 请选择模型 --';
    elements.modelTriggerText.classList.toggle('is-placeholder', !name);
    elements.modelTriggerOnnx.hidden = !(name && hasOnnx);
}

/**
 * 标记当前选中的模型行
 */
function markSelectedModel() {
    const name = elements.modelSelect.value;
    elements.modelList.querySelectorAll('.model-option').forEach((item) => {
        const selected = item.dataset.name === name;
        item.classList.toggle('is-selected', selected);
        item.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
}

/**
 * 选中模型（写回隐藏 select 并触发现有的信息加载逻辑）
 */
function selectModel(name) {
    if (!name) return;
    elements.modelSelect.value = name;
    elements.modelSelect.dispatchEvent(new Event('change'));
    closeModelPanel();
}

/**
 * 模型列表点击（选中 / 删除确认）
 */
function handleModelListClick(e) {
    const delBtn = e.target.closest('.model-del');
    if (delBtn) {
        e.stopPropagation();
        const item = delBtn.closest('.model-option');
        elements.modelList.querySelectorAll('.model-option.is-confirming').forEach((other) => {
            if (other !== item) other.classList.remove('is-confirming');
        });
        item.classList.add('is-confirming');
        return;
    }

    const noBtn = e.target.closest('.model-confirm-no');
    if (noBtn) {
        e.stopPropagation();
        noBtn.closest('.model-option').classList.remove('is-confirming');
        return;
    }

    const yesBtn = e.target.closest('.model-confirm-yes');
    if (yesBtn) {
        e.stopPropagation();
        deleteModel(yesBtn.closest('.model-option'));
        return;
    }

    const main = e.target.closest('.model-option-main');
    if (main) {
        selectModel(main.dataset.name);
    }
}

/**
 * 删除模型（.pth + 同名 .onnx + 同名 .index）
 */
async function deleteModel(item) {
    const name = item.dataset.name;
    const yesBtn = item.querySelector('.model-confirm-yes');
    if (!name || (yesBtn && yesBtn.disabled)) return;

    if (yesBtn) yesBtn.disabled = true;

    try {
        const response = await fetch(`${API_BASE}/api/models/${encodeURIComponent(name)}`, {
            method: 'DELETE'
        });
        const data = await response.json();

        if (!data.success) {
            throw new Error(data.error || '删除失败');
        }

        showToast(`已删除 ${name}`, 'success');

        if (state.selectedModel === name) {
            state.selectedModel = '';
            elements.modelSelect.value = '';
            elements.modelInfo.style.display = 'none';
            updateConvertButton();
        }

        await loadModels();
    } catch (error) {
        if (yesBtn) yesBtn.disabled = false;
        showToast('删除模型失败: ' + error.message, 'error');
        console.error('删除模型失败:', error);
    }
}

/**
 * 处理模型选择
 */
async function handleModelSelect(e) {
    state.selectedModel = e.target.value;
    updateConvertButton();
    syncModelTrigger();
    markSelectedModel();
    
    if (state.selectedModel) {
        // 加载模型详细信息
        elements.modelInfo.style.display = 'block';
        elements.modelVersion.textContent = '加载中...';
        elements.modelSampleRate.textContent = '加载中...';
        
        try {
            const response = await fetch(`${API_BASE}/api/models/${encodeURIComponent(state.selectedModel)}/info`);
            const data = await response.json();
            
            if (data.success && data.model.info) {
                const info = data.model.info;
                elements.modelVersion.textContent = info.version || '未知';
                elements.modelSampleRate.textContent = info.sample_rate ? `${info.sample_rate} Hz` : '未知';
            } else {
                elements.modelVersion.textContent = '未知';
                elements.modelSampleRate.textContent = '未知';
            }
        } catch (error) {
            console.error('加载模型信息失败:', error);
            elements.modelVersion.textContent = '未知';
            elements.modelSampleRate.textContent = '未知';
        }
    } else {
        elements.modelInfo.style.display = 'none';
    }
}

/**
 * 处理拖拽悬停
 */
function handleDragOver(e) {
    e.preventDefault();
    e.currentTarget.classList.add('dragover');
}

/**
 * 处理拖拽离开
 */
function handleDragLeave(e) {
    e.currentTarget.classList.remove('dragover');
}

/**
 * 处理模型拖放
 */
function handleModelDrop(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('dragover');
    
    const files = e.dataTransfer.files;
    if (files.length > 0 && files[0].name.endsWith('.pth')) {
        uploadModel(files[0]);
    } else {
        showToast('请上传 .pth 格式的模型文件', 'error');
    }
}

/**
 * 处理模型上传
 */
function handleModelUpload(e) {
    const file = e.target.files[0];
    if (file) {
        uploadModel(file);
    }
}

/**
 * 上传模型
 */
async function uploadModel(file) {
    const formData = new FormData();
    formData.append('model', file);
    
    elements.uploadProgress.style.display = 'flex';
    elements.progressFill.style.width = '0%';
    elements.progressText.textContent = '0%';
    
    try {
        const xhr = new XMLHttpRequest();
        
        xhr.upload.addEventListener('progress', (e) => {
            if (e.lengthComputable) {
                const percent = Math.round((e.loaded / e.total) * 100);
                elements.progressFill.style.width = `${percent}%`;
                elements.progressText.textContent = `${percent}%`;
            }
        });
        
        xhr.addEventListener('load', () => {
            if (xhr.status === 200) {
                const data = JSON.parse(xhr.responseText);
                if (data.success) {
                    showToast('模型上传成功', 'success');
                    loadModels();
                } else {
                    showToast('模型上传失败: ' + data.error, 'error');
                }
            } else {
                let msg = '模型上传失败';
                if (xhr.status === 413) {
                    msg = '模型文件太大，超过上传限制';
                } else if (xhr.responseText) {
                    try {
                        const d = JSON.parse(xhr.responseText);
                        if (d && d.error) msg += ': ' + d.error;
                    } catch (e) {}
                }
                showToast(msg, 'error');
            }
            elements.uploadProgress.style.display = 'none';
        });
        
        xhr.addEventListener('error', () => {
            showToast('模型上传失败', 'error');
            elements.uploadProgress.style.display = 'none';
        });
        
        xhr.open('POST', `${API_BASE}/api/models/upload`);
        xhr.send(formData);
        
    } catch (error) {
        showToast('模型上传失败', 'error');
        elements.uploadProgress.style.display = 'none';
        console.error('模型上传失败:', error);
    }
}

/**
 * 处理音频拖放
 */
function handleAudioDrop(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('dragover');
    
    const files = e.dataTransfer.files;
    if (files.length > 0) {
        handleAudioFile(files[0]);
    }
}

/**
 * 处理音频上传
 */
function handleAudioUpload(e) {
    const file = e.target.files[0];
    if (file) {
        handleAudioFile(file);
    }
}

/**
 * 处理音频文件
 */
function handleAudioFile(file) {
    const allowedExtensions = ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'aac'];
    const extension = file.name.split('.').pop().toLowerCase();
    
    if (!allowedExtensions.includes(extension)) {
        showToast('不支持的音频格式', 'error');
        return;
    }
    
    state.selectedAudio = file;
    
    // 显示预览
    elements.audioUpload.style.display = 'none';
    elements.audioPreview.style.display = 'block';
    elements.audioName.textContent = file.name;
    elements.audioSize.textContent = formatFileSize(file.size);
    
    // 创建音频预览
    const audioUrl = URL.createObjectURL(file);
    elements.audioPlayer.src = audioUrl;
    
    updateConvertButton();
}

/**
 * 清除音频
 */
function clearAudio() {
    state.selectedAudio = null;
    elements.audioUpload.style.display = 'block';
    elements.audioPreview.style.display = 'none';
    elements.audioFile.value = '';
    updateConvertButton();
}

/**
 * 更新转换按钮状态
 */
function updateConvertButton() {
    elements.convertBtn.disabled = !state.selectedModel || !state.selectedAudio || state.isConverting;
}

/**
 * 开始转换
 */
async function startConvert() {
    if (!state.selectedModel || !state.selectedAudio || state.isConverting) {
        return;
    }
    
    state.isConverting = true;
    updateConvertButton();
    showLoading('正在转换中，请稍候...');
    
    const formData = new FormData();
    formData.append('audio', state.selectedAudio);
    formData.append('model', state.selectedModel);
    formData.append('key', elements.f0UpKey.value);
    formData.append('method', elements.f0Method.value);
    formData.append('index_rate', elements.indexRate.value);
    formData.append('filter_radius', elements.filterRadius.value);
    formData.append('rms_mix_rate', elements.rmsMixRate.value);
    formData.append('protect', elements.protect.value);
    
    try {
        const startTime = Date.now();
        
        const response = await fetch(`${API_BASE}/api/convert`, {
            method: 'POST',
            body: formData
        });
        
        const data = await response.json();
        const endTime = Date.now();
        const duration = ((endTime - startTime) / 1000).toFixed(1);
        
        hideLoading();
        
        if (data.success) {
            state.currentOutputFile = data.output_file;
            showResult(true, duration);
            showToast('转换完成！', 'success');
        } else {
            const stageLabel = STAGE_LABELS[data.stage] || '请求';
            showResult(false, duration, data.error, data.stage);
            showToast(`转换失败（${stageLabel}）：${data.error || '原因未知'}`, 'error');
        }
    } catch (error) {
        hideLoading();
        showResult(false, 0, '无法连接服务器或请求超时');
        showToast('转换请求失败', 'error');
        console.error('转换失败:', error);
    } finally {
        state.isConverting = false;
        updateConvertButton();
    }
}

/**
 * 显示结果
 */
function showResult(success, duration, error = '', stage = '') {
    elements.resultSection.style.display = 'block';
    elements.resultSection.classList.add('fade-in');
    
    if (success) {
        elements.resultStatus.textContent = '成功';
        elements.resultStatus.style.color = 'var(--success-color)';
        elements.resultTime.textContent = `${duration}秒`;
        
        // 加载音频
        elements.resultPlayer.src = `${API_BASE}/api/download/${state.currentOutputFile}`;
        elements.downloadBtn.style.display = 'flex';
        elements.resultError.style.display = 'none';
        elements.resultError.textContent = '';
    } else {
        elements.resultStatus.textContent = '失败';
        elements.resultStatus.style.color = 'var(--danger-color)';
        elements.resultTime.textContent = '-';
        elements.resultPlayer.src = '';
        elements.downloadBtn.style.display = 'none';
        
        // 把具体原因留在结果卡片里（toast 会消失，这里不会）
        if (error) {
            const stageLabel = STAGE_LABELS[stage] || '未知';
            elements.resultError.textContent = `失败原因（${stageLabel}）：${error}`;
        } else {
            elements.resultError.textContent = '转换失败，原因未知';
        }
        elements.resultError.style.display = 'block';
    }
    
    // 滚动到结果
    elements.resultSection.scrollIntoView({ behavior: 'smooth' });
}

/**
 * 下载结果
 */
function downloadResult() {
    if (state.currentOutputFile) {
        const link = document.createElement('a');
        link.href = `${API_BASE}/api/download/${state.currentOutputFile}`;
        link.download = state.currentOutputFile;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }
}

/**
 * 重置表单
 */
function resetForm() {
    state.selectedAudio = null;
    state.currentOutputFile = '';
    
    elements.audioUpload.style.display = 'block';
    elements.audioPreview.style.display = 'none';
    elements.audioFile.value = '';
    elements.resultSection.style.display = 'none';
    
    updateConvertButton();
    
    // 滚动到顶部
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * 显示加载提示
 */
function showLoading(text = '处理中...') {
    elements.loadingText.textContent = text;
    elements.loadingOverlay.style.display = 'flex';
}

/**
 * 隐藏加载提示
 */
function hideLoading() {
    elements.loadingOverlay.style.display = 'none';
}

/**
 * 显示消息提示
 */
function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    
    elements.toastContainer.appendChild(toast);
    
    // 自动移除
    setTimeout(() => {
        toast.style.animation = 'slideIn 0.3s ease reverse';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

/**
 * 格式化文件大小
 */
function formatFileSize(bytes) {
    if (bytes === 0) return '0 B';
    
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// 初始化应用
document.addEventListener('DOMContentLoaded', init);