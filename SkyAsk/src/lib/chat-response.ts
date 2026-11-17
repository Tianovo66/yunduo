import type { SseEvent } from './types';

export interface ResponseState {
  content: string;
  isStreaming?: boolean;
  hasError?: boolean;
  errorMessage?: string;
  activity?: Array<{ stage: string; message: string; state?: 'running' | 'done' | 'error'; tool?: string; detail?: string; sources?: string[]; at?: number }>;
}

/** Preserve partial answers on interruption; completion snapshots never append twice. */
export function applyChatEvent<T extends ResponseState>(message: T, event: SseEvent): T {
  if (event.type === 'chunk' && event.content) return { ...message, content: message.content + event.content };
  if ((event.type === 'status' || event.type === 'tool_result') && event.message) {
    const activity = message.activity ?? [];
    if (event.state) {
      const stage = event.stage || event.tool || event.type;
      const entry = { stage, message: event.message, state: event.state, tool: event.tool, detail: event.detail, sources: event.sources, at: event.at };
      const index = activity.findIndex(item => item.stage === stage && item.state === 'running');
      return { ...message, activity: (index >= 0 ? activity.map((item, i) => i === index ? entry : item) : [...activity, entry]).slice(-30) };
    }
    if (activity[activity.length - 1]?.message === event.message) return message;
    return { ...message, activity: [...activity, { stage: event.stage || event.tool || event.type, message: event.message }].slice(-8) };
  }
  if (event.type === 'done') return { ...message, content: event.fullContent || message.content, isStreaming: false, activity: message.activity?.map(item => item.state === 'running' ? { ...item, state: 'done' } : item) };
  if (event.type === 'error') {
    const errorMessage = event.message || '回复中断，请重试。';
    return { ...message, content: message.content, errorMessage, hasError: true, isStreaming: false, activity: message.activity?.map(item => item.state === 'running' ? { ...item, state: 'error' } : item) };
  }
  return message;
}
