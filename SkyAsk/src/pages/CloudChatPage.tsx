import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { aiService } from '@/lib/services';
import type { SseEvent } from '@/lib/types';
import CloudIP from '@/components/CloudIP';
import ChatMarkdown from '@/components/ChatMarkdown';
import AiUsage from '@/components/AiUsage';
import ChatComposer, { type ChatAttachment } from '@/components/ChatComposer';
import ChatActivity from '@/components/ChatActivity';
import { applyChatEvent, type ResponseState } from '@/lib/chat-response';
import { useAuth } from '@/lib/auth-context';
import { createBufferedTask } from '@/lib/buffered-task';

interface ChatMessage extends ResponseState {
  attachments?: ChatAttachment[];
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
  hasError?: boolean;
  mode?: 'speed' | 'guide';
}

interface ChatThread {
  id: string;
  title: string;
  source?: { from: string; questionId: number };
  selfCheckId?: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

const QUICK_QUESTIONS = ['看看我的学习档案', '帮我讲讲 MEL 原则', '出一道相似题练练'];
const storageKey = (userId: number) => `flyask_chat_threads_v2_${userId}`;

function loadThreads(userId: number): ChatThread[] {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(t => t && typeof t.id === 'string' && Array.isArray(t.messages)).map(t => ({
      ...t,
      messages: t.messages.filter((m: ChatMessage) => m && typeof m.content === 'string' && ['user', 'assistant'].includes(m.role))
        .map((m: ChatMessage) => m.isStreaming ? { ...m, isStreaming: false, hasError: true, errorMessage: '上次回复中断，已保留收到的内容，请重试。' } : m),
    })) : [];
  } catch {
    return [];
  }
}
function saveThreads(userId: number, list: ChatThread[]) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(list.slice(0, 50)));
  } catch {
    /* 忽略配额/隐私模式异常 */
  }
}
function newId() {
  return `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}
function titleOf(firstUserMsg: string): string {
  const t = firstUserMsg.trim();
  return t.length > 14 ? t.slice(0, 14) + '…' : t;
}

/**
 * 问答页 —— 与 AI agent（云朵）对话的唯一入口。
 * 接入后端 /api/ai/chat（SSE 流式，question_id>0 时附带题目上下文）。
 * 对话列表按账号保存在本地，thread_id 让后端按会话和模式读取上下文。
 * 头部「历史」抽屉可切换 / 新建对话；从刷题跳转（?from=&questionId=）时自动新开一条对话。
 */
export default function CloudChatPage() {
  const { user } = useAuth();
  return user ? <CloudChatSession key={user.id} userId={user.id} /> : null;
}
function CloudChatSession({ userId }: { userId: number }) {
  const [searchParams] = useSearchParams();
  const from = searchParams.get('from');
  const rawQuestionId = Number(searchParams.get('questionId'));
  const questionId = Number.isSafeInteger(rawQuestionId) && rawQuestionId > 0 ? rawQuestionId : null;
  const rawCheckId = searchParams.get('selfCheckId');
  const selfCheckId = rawCheckId && /^[a-f0-9-]{36}$/i.test(rawCheckId) ? rawCheckId : null;

  const [threads, setThreads] = useState<ChatThread[]>(() => loadThreads(userId));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [learningConsent, setLearningConsent] = useState(false);
  const [personalLearningAvailable, setPersonalLearningAvailable] = useState(false);
  useEffect(() => {
    let active = true;
    void aiService.runtime().then(value => {
      if (!active) return;
      setPersonalLearningAvailable(value.personalLearningAvailable);
      if (value.serviceStatus === 'maintenance') setNotice('智能体服务正在维护，暂时无法生成回复。已有对话仍可查看，请稍后重试。');
      else setNotice(previous => previous.startsWith('智能体服务正在维护') ? '' : previous);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const followReplyRef = useRef(true);
  const requestRef = useRef<AbortController | null>(null);
  const bootRef = useRef(false);
  // 🔴 source 标识（from|questionId）：发生变化（切题后再次问云朵）时强制重新初始化，
  // 修复「复用上一道题会话、显示上一次做题结果」的 bug。
  const lastBootKey = useRef<string | null>(null);

  // 学习模式开关：speed（极速，直接给答案）/ guide（学习，苏格拉底式引导）。偏好持久化到 localStorage。
  const [chatMode, setChatMode] = useState<'speed' | 'guide'>(
    () => {
      try { return localStorage.getItem('skyask_chat_mode') === 'guide' ? 'guide' : 'speed'; }
      catch { return 'speed'; }
    }
  );
  const applyMode = useCallback((m: 'speed' | 'guide') => {
    setChatMode(m);
    try { localStorage.setItem('skyask_chat_mode', m); } catch { /* 隐私模式忽略 */ }
  }, []);

  const scrollToBottom = useCallback(() => {
    if (followReplyRef.current) messagesEndRef.current?.scrollIntoView({ block: 'end', behavior: 'auto' });
  }, []);
  useEffect(() => { scrollToBottom(); }, [messages, scrollToBottom]);

  // 初始化：从刷题跳转 → 新开对话；否则载入最近一条。
  // 🔴 依赖 from/questionId：source 变化（同一 /chat 路由下 questionId 变更，React Router 复用组件）
  //    时重新初始化，保证每道题都有独立对话，不再复用上一道题的会话与题目上下文。
  useEffect(() => {
    const key = `${from ?? ''}|${questionId ?? ''}|${selfCheckId ?? ''}`;
    // StrictMode 双执行 / 同一次进入的重复渲染：source 未变则只初始化一次
    if (bootRef.current && lastBootKey.current === key) return;
    requestRef.current?.abort();
    requestRef.current = null;
    setLoading(false);
    followReplyRef.current = true;
    bootRef.current = true;
    lastBootKey.current = key;
    if (selfCheckId) {
      const t: ChatThread = { id: newId(), title: '来自自测 · 核对依据', selfCheckId, messages: [], createdAt: Date.now(), updatedAt: Date.now() };
      setThreads(prev => [t, ...prev]); setActiveId(t.id); setMessages([]);
      setInput('帮我检查这次自测的列式和依据，先指出一个需要核对的地方。');
    } else if (from && questionId) {
      const t: ChatThread = {
        id: newId(),
        title: `来自刷题 · 题目 #${questionId}`,
        source: { from, questionId },
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setThreads((prev) => [t, ...prev]);
      setActiveId(t.id);
      setMessages([]);
      setInput('帮我理解这道题的思路。');
    } else if (threads.length > 0) {
      setActiveId(threads[0].id);
      setMessages(threads[0].messages);
    } else {
      const t: ChatThread = { id: newId(), title: '新对话', messages: [], createdAt: Date.now(), updatedAt: Date.now() };
      setThreads([t]);
      setActiveId(t.id);
    }
  }, [from, questionId, selfCheckId]);

  useEffect(() => () => requestRef.current?.abort(), []);

  const latestThreadsRef = useRef(threads);
  latestThreadsRef.current = threads;
  const persistenceRef = useRef<ReturnType<typeof createBufferedTask>>();
  if (!persistenceRef.current) persistenceRef.current = createBufferedTask(500);

  // Save at most twice a second while streaming, immediately on completion.
  useEffect(() => {
    if (!activeId) return;
    persistenceRef.current!.schedule(() => {
      const next = latestThreadsRef.current.map(t => {
        if (t.id !== activeId) return t;
        const firstUser = messages.find(m => m.role === 'user');
        const title = t.title === '新对话' && firstUser ? titleOf(firstUser.content) : t.title;
        return { ...t, messages, title, updatedAt: Date.now() };
      });
      latestThreadsRef.current = next;
      saveThreads(userId, next);
      setThreads(next);
    });
    if (!loading) persistenceRef.current!.flush();
  }, [messages, activeId, loading, userId]);

  useEffect(() => {
    const flush = () => persistenceRef.current!.flush();
    const visibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      flush();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [userId]);

  const openThread = (id: string) => {
    if (loading) return;
    persistenceRef.current!.flush();
    const t = latestThreadsRef.current.find((x) => x.id === id);
    if (!t) return;
    setActiveId(id);
    setMessages(t.messages);
    setInput('');
    setNotice('');
    followReplyRef.current = true;
    setDrawerOpen(false);
  };

  const newThread = () => {
    if (loading) return;
    persistenceRef.current!.flush();
    const t: ChatThread = {
      id: newId(),
      title: '新对话',
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setThreads((prev) => [t, ...prev]);
    setActiveId(t.id);
    setMessages([]);
    setInput('');
    setDrawerOpen(false);
    setNotice('');
    followReplyRef.current = true;
  };

  const sendMessage = useCallback(
    async (text: string, history: ChatMessage[] = messages, attachments: ChatAttachment[] = []) => {
      const trimmed = text.trim();
      if (!trimmed || loading) return;
      const userMsg: ChatMessage = { role: 'user', content: trimmed, attachments };
      const assistantMsg: ChatMessage = { role: 'assistant', content: '', isStreaming: true, mode: chatMode };
      const next = [...history, userMsg, assistantMsg];
      const controller = new AbortController();
      requestRef.current = controller;
      followReplyRef.current = true;
      setMessages(next);
      setLoading(true);
      setInput('');
      setNotice('');
      const qid = threads.find((t) => t.id === activeId)?.source?.questionId || 0;
      try {
        await aiService.sendChat(qid, trimmed, (event: SseEvent) => {
          if (controller.signal.aborted) return;
          if (event.type === 'chunk' && event.content) {
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              return last?.role === 'assistant'
                ? [...prev.slice(0, -1), applyChatEvent(last, event)] : prev;
            });
            scrollToBottom();
          } else if (event.type === 'done') {
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              return last ? [...prev.slice(0, -1), applyChatEvent(last, event)] : prev;
            });
            setLoading(false);
          } else if (event.type === 'error') {
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              return last ? [...prev.slice(0, -1), applyChatEvent(last, event)] : prev;
            });
            setLoading(false);
          } else if (event.type === 'status' || event.type === 'tool_result') {
            setMessages(prev => {
              const last = prev[prev.length - 1];
              return last?.role === 'assistant' ? [...prev.slice(0, -1), applyChatEvent(last, event)] : prev;
            });
          }
        }, chatMode, { threadId: activeId ?? undefined, selfCheckId: threads.find(t => t.id === activeId)?.selfCheckId, signal: controller.signal, learningConsent, attachments });
      } catch (error) {
        if (controller.signal.aborted) return;
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          return last ? [...prev.slice(0, -1), applyChatEvent(last, { type: 'error', message: error instanceof Error ? error.message : '回复未完成，请检查网络后重试。' })] : prev;
        });
        setLoading(false);
      } finally {
        if (requestRef.current === controller) requestRef.current = null;
      }
    },
    [loading, scrollToBottom, messages, threads, activeId, chatMode, learningConsent]
  );

  const handleRetryLast = () => {
    if (loading || !messages[messages.length - 1]?.hasError) return;
    let retryIndex = messages.length - 2;
    while (retryIndex >= 0 && messages[retryIndex].role !== 'user') retryIndex--;
    if (retryIndex < 0) return;
    void sendMessage(messages[retryIndex].content, messages.slice(0, retryIndex), messages[retryIndex].attachments);
  };

  const handleCopy = async (content: string) => {
    try { await navigator.clipboard.writeText(content); setNotice('回复已复制'); }
    catch { setNotice('未能自动复制，请长按回复选择文字。'); }
  };

  return (
    <div className="h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))] min-h-0 w-full min-w-0 max-w-3xl mx-auto bg-mist flex flex-col font-sans">
      {/* 头部：历史抽屉触发 + 云朵 + 简介 */}
      <header className="shrink-0 px-4 pt-4 pb-3 flex items-center gap-3 bg-gradient-to-b from-primary-100 to-mist">
        <button
          onClick={() => setDrawerOpen(true)}
          className="p-2 -ml-2 rounded-full bg-white/80 text-ink/60 hover:bg-white active:scale-95 transition-transform"
          aria-label="历史对话"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </button>
        <CloudIP expression="default" size={44} className="shrink-0" />
        <div className="flex-1 min-w-0">
          <h1 className="text-[17px] font-bold text-ink leading-tight">云朵</h1>
        </div>
        {loading && (
          <div className="w-5 h-5 border-2 border-primary-400 border-t-transparent rounded-full animate-spin shrink-0" />
        )}
      </header>

      <AiUsage />
      {personalLearningAvailable && <label className="mx-4 my-2 flex min-h-11 items-start gap-2 text-xs leading-5 text-ink/80">
        <input type="checkbox" checked={learningConsent} disabled={loading} onChange={event => setLearningConsent(event.target.checked)} className="mt-1 h-4 w-4 shrink-0" />
        允许本次对话读取我的学习记录，并将新练习结果写回飞问。学习请求由云朵智能体处理，可随时取消后续授权。
      </label>}

      {/* 模式决定回复策略，既有回复保留当时的模式标识。 */}
      <div className="shrink-0 px-4 py-1.5 flex flex-col items-center gap-2 bg-mist">
        <div className="inline-flex rounded-full bg-white/80 p-0.5 border border-line text-[12px] font-semibold">
          <button
            type="button"
            onClick={() => applyMode('speed')}
            disabled={loading}
            className={cn('min-h-11 px-3.5 py-1.5 rounded-full transition-colors', chatMode === 'speed' ? 'bg-primary-400 text-ink' : 'text-ink/70')}
            aria-pressed={chatMode === 'speed'}
          >
            极速模式
          </button>
          <button
            type="button"
            onClick={() => applyMode('guide')}
            disabled={loading}
            className={cn('min-h-11 px-3.5 py-1.5 rounded-full transition-colors', chatMode === 'guide' ? 'bg-primary-400 text-ink' : 'text-ink/70')}
            aria-pressed={chatMode === 'guide'}
          >
            学习模式
          </button>
        </div>
        <p className="text-xs leading-relaxed text-ink/70">{chatMode === 'guide' ? '一次一个问题，跟着提示梳理思路' : '先看结论，再理解关键依据'}</p>
      </div>

      {threads.find(t => t.id === activeId)?.source && (
        <p className="shrink-0 mx-4 mt-2 text-xs leading-relaxed text-ink/70">
          来自刷题 · 题目 #{threads.find(t => t.id === activeId)?.source?.questionId} · 提问时带入原题和作答背景
        </p>
      )}
      {threads.find(t => t.id === activeId)?.selfCheckId && <p className="shrink-0 mx-4 mt-2 text-xs leading-relaxed text-ink/70">来自学习自测 · 提问时带入题目、首次作答与文字依据</p>}

      {/* 对话区 */}
      <div ref={conversationRef} className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-4" onScroll={() => {
        const el = conversationRef.current;
        if (el) followReplyRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
      }}>
        {messages.length === 0 && (
          <div className="text-center py-16">
            <div className="mx-auto mb-4 w-28">
              <CloudIP expression="default" size={104} float />
            </div>
            <p className="text-[15px] font-semibold text-ink/50">有任何不懂的，都可以来问云朵</p>
          </div>
        )}

        {messages.map((msg, i) => {
          const isUser = msg.role === 'user';
          return (
            <div key={i} className={`flex min-w-0 gap-2 ${isUser ? 'flex-row-reverse' : ''}`}>
              {!isUser && (
                <div className="w-8 h-8 shrink-0 rounded-full bg-primary-50 flex items-center justify-center">
                  <CloudIP expression="thinking" size={26} />
                </div>
              )}
              <div className={`min-w-0 flex flex-col ${isUser ? 'max-w-[88%] items-end' : 'flex-1 items-start'}`}>
                {!isUser && msg.mode && <span className="mb-1 text-xs text-ink/70">{msg.mode === 'guide' ? '学习模式' : '极速模式'}</span>}
                {!isUser && <ChatActivity response={msg} />}
                <div
                  className={`min-w-0 max-w-full px-3.5 py-3 text-[16px] leading-relaxed shadow-sm ${
                    isUser
                      ? 'bg-primary-400 text-ink rounded-2xl rounded-br-md'
                      : 'bg-white text-ink border border-line rounded-2xl rounded-bl-md'
                  }`}
                >
                  {isUser && msg.attachments?.map((attachment, index) => <details key={index} className="mb-2 max-w-full text-sm">
                    <summary className="cursor-pointer break-all py-1">附件：{attachment.name}</summary>
                    <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{attachment.text}</p>
                  </details>)}
                  {msg.isStreaming && msg.content.length === 0 ? (
                    <div className="flex gap-1 py-1">
                      {[0, 1, 2].map((d) => (
                        <span
                          key={d}
                          className="w-1.5 h-1.5 bg-ink/50 rounded-full motion-safe:animate-pulse"
                          style={{ animationDelay: `${d * 0.15}s` }}
                        />
                      ))}
                    </div>
                  ) : (
                    isUser ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{msg.content}</p> : <ChatMarkdown content={msg.content} />
                  )}
                </div>
                {!isUser && !msg.isStreaming && (msg.content || msg.hasError) && (
                  <div className="flex gap-3 mt-1 ml-1">
                    {msg.hasError ? (
                      <button
                        className="min-h-11 px-1 text-xs text-ink/70 hover:text-ink flex items-center gap-1 disabled:opacity-50"
                        onClick={handleRetryLast}
                        disabled={loading || i !== messages.length - 1}
                      >
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                        重试
                      </button>
                    ) : (
                      <button
                        className="min-h-11 px-1 text-xs text-ink/70 hover:text-ink flex items-center gap-1"
                        onClick={() => void handleCopy(msg.content)}
                      >
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                        复制
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* 快捷提问 */}
      {messages.length === 0 && (
        <div className="px-4 pb-2 flex flex-wrap gap-2">
          {QUICK_QUESTIONS.map((q) => (
            <button
              key={q}
              onClick={() => sendMessage(q)}
              className="px-3.5 py-2 rounded-full bg-white border border-line text-[12px] font-semibold text-ink/70 active:scale-95 transition-transform"
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {notice && <p role="status" className="bg-white px-4 py-2 text-xs text-ink/80">{notice}</p>}
      <ChatComposer key={activeId ?? 'new'} conversationKey={activeId ?? 'new'} value={input} onChange={setInput} busy={loading}
        onSend={(text, attachments) => { void sendMessage(text, messages, attachments); }} />

      {/* 历史对话抽屉 */}
      {drawerOpen && (
        <>
          <div className="fixed inset-0 bg-ink/40 z-40" onClick={() => setDrawerOpen(false)} />
          <div className="fixed inset-y-0 left-0 w-[78%] max-w-xs bg-white z-50 flex flex-col shadow-xl">
            <div className="px-4 py-4 border-b border-line flex items-center justify-between">
              <h2 className="text-[16px] font-bold text-ink">对话记录</h2>
              <button onClick={() => setDrawerOpen(false)} className="p-1.5 rounded-full hover:bg-mist" aria-label="关闭">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div className="px-3 py-3">
              <button
                onClick={newThread}
                disabled={loading}
                className="w-full h-10 rounded-xl bg-primary-400 text-white text-sm font-semibold active:scale-[0.99] transition-transform"
              >
                + 新对话
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-2">
              {threads.length === 0 ? (
                <p className="text-center text-[13px] text-ink/40 mt-8">还没有历史对话</p>
              ) : (
                threads.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => openThread(t.id)}
                    disabled={loading}
                    className={cn(
                      'w-full text-left rounded-xl border px-3 py-2.5 active:scale-[0.99] transition-transform',
                      t.id === activeId ? 'border-primary-300 bg-primary-50' : 'border-line bg-white'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex-1 min-w-0 truncate text-[13px] font-medium text-ink">
                        {t.title}
                      </span>
                      {t.source && (
                        <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-orange-50 text-orange-500">刷题</span>
                      )}
                    </div>
                    <p className="text-[11px] text-ink/40 mt-0.5">
                      {t.messages.length} 条 · {new Date(t.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </button>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function cn(...classes: Array<string | false | undefined>) {
  return classes.filter(Boolean).join(' ');
}
