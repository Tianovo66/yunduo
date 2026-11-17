import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Paperclip, Plus, Mic, Square, Send, X, Loader2 } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { aiService } from '@/lib/services';

export interface ChatAttachment { name: string; text: string }
interface DraftAttachment extends ChatAttachment { id: string; preview?: string; warning?: string }
interface SpeechResult { isFinal: boolean; 0: { transcript: string } }
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
}
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const control = 'h-11 w-11 shrink-0 rounded-full inline-flex items-center justify-center text-ink hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 disabled:opacity-50';

export default function ChatComposer({ value, onChange, onSend, busy, conversationKey }: {
  value: string; onChange: (value: string) => void;
  onSend: (text: string, attachments: ChatAttachment[]) => void;
  busy: boolean; conversationKey: string;
}) {
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [processing, setProcessing] = useState(false);
  const [notice, setNotice] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [interim, setInterim] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const captureInput = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStream = useRef<MediaStream | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const recognitionTimer = useRef<ReturnType<typeof setTimeout>>();
  const upload = useRef<AbortController | null>(null);
  const urls = useRef(new Set<string>());
  const valueRef = useRef(value);
  valueRef.current = value;
  const blocked = busy || processing || recording;
  const stopCamera = () => {
    cameraStream.current?.getTracks().forEach(track => track.stop());
    cameraStream.current = null;
    setCameraReady(false);
  };

  useEffect(() => {
    setAttachments([]); setProcessing(false); setNotice(''); setInterim(''); setRecording(false);
    upload.current?.abort(); recognition.current?.abort(); clearTimeout(recognitionTimer.current);
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current.clear();
    return () => {
      upload.current?.abort();
      if (recognition.current) {
        recognition.current.onresult = null; recognition.current.onend = null; recognition.current.onerror = null;
        recognition.current.abort();
      }
      clearTimeout(recognitionTimer.current);
      cameraStream.current?.getTracks().forEach(track => track.stop());
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current.clear();
    };
  }, [conversationKey]);

  useEffect(() => {
    if (!cameraOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境无法调用相机，请使用相册，或在HTTPS页面打开');
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false });
        if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
        cameraStream.current = stream;
        if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
        setCameraReady(true);
      } catch (error) {
        if (!cancelled) {
          stopCamera(); setCameraOpen(false);
          setNotice(error instanceof DOMException ? '无法使用相机，请检查相机权限或选择相册中的照片。' : (error as Error).message);
        }
      }
    })();
    return () => { cancelled = true; stopCamera(); };
  }, [cameraOpen]);

  async function chooseFile(file?: File) {
    if (!file || blocked) return;
    setMenuOpen(false); setNotice('');
    if (attachments.length >= 3) { setNotice('一次最多添加3个附件，请先移除一个。'); return; }
    if (file.size > 10 * 1024 * 1024) { setNotice('文件超过10MB，请压缩或只保留题目所在部分。'); return; }
    const controller = new AbortController(); upload.current = controller;
    setProcessing(true);
    let prepared = file;
    try {
      // Resize camera photos before transport. The server independently validates all input.
      if (file.type.startsWith('image/')) {
        const bitmap = await createImageBitmap(file);
        try {
          const ratio = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(bitmap.width * ratio); canvas.height = Math.round(bitmap.height * ratio);
          const context = canvas.getContext('2d');
          if (!context) throw new Error('图片处理失败，请更换图片');
          context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('图片压缩失败')), 'image/jpeg', .86));
          prepared = new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
        } finally { bitmap.close(); }
      }
      if (controller.signal.aborted) return;
      const result = await aiService.readAttachment(prepared, controller.signal);
      if (controller.signal.aborted) return;
      const preview = prepared.type.startsWith('image/') ? URL.createObjectURL(prepared) : undefined;
      if (preview) urls.current.add(preview);
      setAttachments(previous => [...previous, { ...result, id: crypto.randomUUID(), preview }]);
      setNotice('已识别，请核对题干、公式和图表条件，可展开修改后发送。');
    } catch (error) {
      if (!controller.signal.aborted) setNotice((error as Error).message || '附件识别失败，请重试');
    } finally {
      if (upload.current === controller) { upload.current = null; setProcessing(false); }
      window.dispatchEvent(new Event('flyask-ai-finished'));
    }
  }
  function voice() {
    if (recording) { recognition.current?.stop(); return; }
    const speech = window as SpeechWindow;
    const Constructor = speech.SpeechRecognition || speech.webkitSpeechRecognition;
    if (!Constructor) { setNotice('当前浏览器不支持语音转文字，可使用系统键盘的语音输入。'); return; }
    if (!window.isSecureContext) { setNotice('语音输入需要HTTPS安全连接。'); return; }
    const instance = new Constructor(); recognition.current = instance;
    instance.lang = 'zh-CN'; instance.continuous = true; instance.interimResults = true;
    instance.onresult = event => {
      if (recognition.current !== instance) return;
      let final = '', partial = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) final += result[0].transcript; else partial += result[0].transcript;
      }
      if (final) {
        const full = valueRef.current + final;
        const next = full.slice(0, 2000);
        valueRef.current = next; onChange(next);
        if (full.length > 2000) { setNotice('输入已达到2000字上限，请先发送这一段。'); instance.stop(); }
      }
      setInterim(partial);
    };
    instance.onerror = event => {
      const reasons: Record<string, string> = { 'not-allowed': '麦克风权限未开启，请在浏览器设置中允许。', 'audio-capture': '未找到可用麦克风，请检查设备。', 'no-speech': '没有听清，请重试。', network: '语音识别网络不可用，请重试或使用键盘输入。' };
      setNotice(reasons[event.error] || '语音识别中断，请重试。');
      setRecording(false); setInterim(''); clearTimeout(recognitionTimer.current);
    };
    instance.onend = () => {
      if (recognition.current !== instance) return;
      recognition.current = null; setRecording(false); setInterim(''); clearTimeout(recognitionTimer.current);
    };
    try {
      setNotice(''); instance.start(); setRecording(true);
      recognitionTimer.current = setTimeout(() => instance.stop(), 60000);
    } catch { setNotice('语音输入启动失败，请检查麦克风权限。'); }
  }
  function submit() {
    if (blocked || (!value.trim() && !attachments.length) || attachments.some(a => !a.text.trim())) return;
    onSend(value.trim() || '请帮我识别并讲解附件中的题目。', attachments.map(({ name, text }) => ({ name, text })));
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current.clear(); setAttachments([]); setNotice('');
  }
  function capture() {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement('canvas'); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob(blob => { if (blob) { setCameraOpen(false); void chooseFile(new File([blob], `拍照题目-${Date.now()}.jpg`, { type: 'image/jpeg' })); } }, 'image/jpeg', .9);
  }
  return <div className="shrink-0 border-t border-line bg-white px-3 py-3 sm:px-4">
    {attachments.length > 0 && <div className="mb-3 max-h-64 overflow-y-auto space-y-2">
      {attachments.map(item => <div key={item.id} className="rounded-lg border border-line p-2">
        <div className="flex items-center gap-2">
          {item.preview ? <a href={item.preview} target="_blank" rel="noreferrer" aria-label={`查看${item.name}原图`}><img src={item.preview} alt={item.name} className="h-12 w-12 rounded object-cover" /></a> : <Paperclip className="h-5 w-5 shrink-0" />}
          <span className="min-w-0 flex-1 truncate text-sm text-ink">{item.name}</span>
          <button className={control} aria-label={`移除${item.name}`} disabled={blocked} onClick={() => {
            if (item.preview) { URL.revokeObjectURL(item.preview); urls.current.delete(item.preview); }
            setAttachments(previous => previous.filter(a => a.id !== item.id));
          }}><X size={18} /></button>
        </div>
        <details className="mt-1 text-sm text-ink">
          <summary className="cursor-pointer py-2">核对／修改识别内容（{item.text.length}字）</summary>
          {item.warning && <p className="mb-2 text-xs leading-relaxed text-ink/80">{item.warning}</p>}
          <textarea aria-label={`${item.name}的识别内容`} disabled={blocked} value={item.text} maxLength={6000} rows={5}
            onChange={e => setAttachments(previous => previous.map(a => a.id === item.id ? { ...a, text: e.target.value } : a))}
            className="w-full resize-y rounded border border-line p-2 text-base focus-visible:outline-primary-500" />
        </details>
      </div>)}
    </div>}
    <div aria-live="polite" role="status" className="text-xs leading-relaxed text-ink/80">
      {processing ? <div className="mb-2 flex items-center gap-2"><Loader2 className="h-4 w-4 motion-safe:animate-spin" />正在读取题目…<button className="ml-auto min-h-9 px-2 underline" onClick={() => { upload.current?.abort(); setProcessing(false); }}>取消</button></div> : notice && <p className="mb-2">{notice}</p>}
      {recording && <p className="mb-2">正在听，点击停止后核对文字。{interim}</p>}
    </div>
    <div className="flex items-end gap-1 sm:gap-2">
      <textarea aria-label="向云朵提问" value={value} onChange={event => onChange(event.target.value)} disabled={busy || processing}
        maxLength={2000} rows={1} placeholder={busy ? '云朵正在想…' : '输入问题…'}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }}
        className="min-h-11 max-h-32 min-w-0 flex-1 resize-y rounded-2xl border border-line bg-mist px-3 py-2.5 text-base leading-6 text-ink outline-none placeholder:text-ink/70 focus:border-primary-500 disabled:opacity-60" />
      <button type="button" aria-label={recording ? '停止语音输入' : '语音输入'} aria-pressed={recording} disabled={busy || processing} onClick={voice} className={control + (recording ? ' bg-red-50 text-red-700' : '')}>{recording ? <Square size={18} /> : <Mic size={21} />}</button>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild><button type="button" className={control} disabled={blocked || attachments.length >= 3} aria-label="添加照片或文件"><Plus size={23} /></button></PopoverTrigger>
        <PopoverContent side="top" align="end" className="w-52 p-1.5">
          {[{ label: '拍照', Icon: Camera, action: () => {
            setMenuOpen(false);
            if (window.matchMedia('(pointer: coarse)').matches) captureInput.current?.click(); else setCameraOpen(true);
          } }, { label: '相册', Icon: ImagePlus, action: () => photoInput.current?.click() }, { label: '文件', Icon: Paperclip, action: () => fileInput.current?.click() }].map(({ label, Icon, action }) =>
            <button key={label} type="button" onClick={() => { setMenuOpen(false); action(); }} className="flex min-h-11 w-full items-center gap-3 rounded px-3 text-sm text-ink hover:bg-mist focus-visible:outline-primary-500"><Icon size={19} />{label}</button>)}
          <p className="px-3 py-2 text-xs leading-relaxed text-ink/80">图片、PDF（最多3页）、Word、TXT、MD，每个不超过10MB。</p>
        </PopoverContent>
      </Popover>
      <button type="button" className={control + ' bg-primary-400 hover:bg-primary-500'} onClick={submit} disabled={blocked || (!value.trim() && !attachments.length) || attachments.some(a => !a.text.trim())} aria-label="发送"><Send size={20} /></button>
    </div>
    <input ref={captureInput} type="file" accept="image/*" capture="environment" className="hidden" aria-label="拍摄题目" onChange={e => { void chooseFile(e.target.files?.[0]); e.target.value = ''; }} />
    <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label="选择题目照片" onChange={e => { void chooseFile(e.target.files?.[0]); e.target.value = ''; }} />
    <input ref={fileInput} type="file" accept=".pdf,.docx,.txt,.md,.jpg,.jpeg,.png,.webp" className="hidden" aria-label="选择题目文件" onChange={e => { void chooseFile(e.target.files?.[0]); e.target.value = ''; }} />
    <Dialog open={cameraOpen} onOpenChange={setCameraOpen}><DialogContent className="max-w-xl">
      <DialogTitle>拍摄题目</DialogTitle><DialogDescription>让题干、选项和图表完整入镜，保持清晰。</DialogDescription>
      <video ref={videoRef} autoPlay playsInline muted className="max-h-[55dvh] w-full rounded-lg bg-ink" />
      <button type="button" disabled={!cameraReady} onClick={capture} className="min-h-11 rounded-lg bg-primary-400 px-4 font-semibold text-ink disabled:opacity-50">拍照并识别</button>
    </DialogContent></Dialog>
  </div>;
}
