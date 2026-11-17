import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import ChatComposer, { type ChatAttachment } from '@/components/ChatComposer';
import ChatActivity from '@/components/ChatActivity';
import { applyChatEvent, type ResponseState } from '@/lib/chat-response';
import CloudIP from '@/components/CloudIP';
import ChatMarkdown from '@/components/ChatMarkdown';
import AiUsage from '@/components/AiUsage';
import { aiService } from '@/lib/services';
import type { SseEvent } from '@/lib/types';

interface ChatMessage extends ResponseState {
  attachments?: ChatAttachment[];
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
  hasError?: boolean;
}

export default function AIChatPage() {
  const { id: questionIdStr } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const questionId = parseInt(questionIdStr || '0');
  const stem = (location.state as any)?.stem;
  const questionType = (location.state as any)?.questionType;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const questionIdRef = useRef(questionId);
  questionIdRef.current = questionId;

  const scrollToBottom = useCallback(() => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, scrollToBottom]);

  // Load conversation history on mount
  const historyLoadedRef = useRef(false);
  useEffect(() => {
    aiService.getHistory(questionId).then(history => {
      if (history.length > 0) {
        setMessages(history.map(h => ({
          role: h.role as 'user' | 'assistant',
          content: h.content,
          isStreaming: false,
        })));
      }
      historyLoadedRef.current = true;
    });
  }, [questionId]);

  const sendMessage = useCallback(async (text: string, attachments: ChatAttachment[] = []) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    const userMsg: ChatMessage = { role: 'user', content: trimmed, attachments };
    const assistantMsg: ChatMessage = { role: 'assistant', content: '', isStreaming: true };

    setMessages(prev => [...prev, userMsg, assistantMsg]);
    setLoading(true);
    setInput('');

    const qid = questionIdRef.current;

    try {
      await aiService.sendChat(qid, trimmed, (event: SseEvent) => {
        if (event.type === 'chunk' && event.content) {
          setMessages(prev => {
            const last = prev[prev.length - 1];
            return last?.role === 'assistant'
              ? [...prev.slice(0, -1), applyChatEvent(last, event)] : prev;
          });
          scrollToBottom();
        } else if (event.type === 'done') {
          setMessages(prev => {
            const last = prev[prev.length - 1];
            return last ? [...prev.slice(0, -1), applyChatEvent(last, event)] : prev;
          });
          setLoading(false);
        } else if (event.type === 'error') {
          setMessages(prev => {
            const last = prev[prev.length - 1];
            return last ? [...prev.slice(0, -1), applyChatEvent(last, event)] : prev;
          });
          setLoading(false);
        } else if (event.type === 'status' || event.type === 'tool_result') {
          setMessages(prev => {
            const last = prev[prev.length - 1];
            return last?.role === 'assistant' ? [...prev.slice(0, -1), applyChatEvent(last, event)] : prev;
          });
        } else if (event.type === 'session') {
          // session key received, no UI update needed
        }
      }, 'speed', { attachments, threadId: `question_${qid}` });
    } catch (error) {
      setMessages(prev => {
        const last = prev[prev.length - 1];
        return last ? [...prev.slice(0, -1), applyChatEvent(last, { type: 'error', message: error instanceof Error ? error.message : '回复未完成，请检查网络后重试' })] : prev;
      });
      setLoading(false);
    }
  }, [scrollToBottom]);

  // Auto-send initial message for bound questions
  const autoSentRef = useRef(false);
  useEffect(() => {
    if (!autoSentRef.current && historyLoadedRef.current && questionId > 0 && messages.length === 0) {
      autoSentRef.current = true;
      sendMessage('请帮我解析一下这道题');
    }
  }, [questionId, messages.length, sendMessage]);

  const handleRetryLast = () => {
    const userMsgs = messages.filter(m => m.role === 'user');
    if (userMsgs.length === 0) return;
    const lastUserMsg = userMsgs[userMsgs.length - 1];
    setMessages(prev => prev.slice(0, -2));
    sendMessage(lastUserMsg.content, lastUserMsg.attachments);
  };

  const handleCopy = (content: string) => {
    navigator.clipboard.writeText(content);
  };

  const TYPE_LABELS: Record<string, string> = {
    single: '单选题',
    multiple: '多选题',
    judge: '判断题',
    fill: '填空题',
  };

  return (
    <div className="min-h-screen bg-mist flex flex-col">
      <header className="bg-white border-b px-4 py-3 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-1 hover:bg-mist rounded">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <div className="flex items-center gap-2">
            <CloudIP expression="thinking" size={32} />
            <h1 className="text-lg font-bold text-ink">云朵</h1>
          </div>
        </div>
        {loading && (
          <div className="w-5 h-5 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
        )}
      </header>

      <AiUsage />

      {stem && (
        <div className="mx-3 mt-3 p-3 bg-primary-50 rounded-xl border border-primary-100">
          <div className="flex items-center gap-2 mb-1">
            <svg className="w-4 h-4 text-primary-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            <span className="text-xs font-bold text-primary-700">题目 #{questionId}</span>
            {questionType && (
              <span className="text-xs px-2 py-0.5 rounded bg-primary-100 text-primary-700">
                {TYPE_LABELS[questionType] || questionType}
              </span>
            )}
          </div>
          <p className="text-sm text-gray-700 line-clamp-3">{stem}</p>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && (
          questionId > 0 ? (
            <div className="text-center py-12">
              <div className="w-8 h-8 border-2 border-primary-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              <p className="text-sm text-ink/40">正在连接云朵...</p>
            </div>
          ) : (
            <div className="text-center py-16">
              <div className="mx-auto mb-4 w-16 h-16">
                <CloudIP expression="default" size={64} />
              </div>
              <p className="text-base font-bold text-primary-700 mb-2">你好，我是云朵 👋</p>
              <p className="text-sm text-ink/40">民航空管、飞行原理、航空气象、航空法规……<br />有什么专业问题尽管问我。</p>
            </div>
          )
        )}

        {messages.map((msg, i) => {
          const isUser = msg.role === 'user';
          return (
            <div key={i} className={`flex min-w-0 gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                isUser ? 'bg-primary-500' : ''
              }`}>
                {isUser ? (
                  <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                  </svg>
                ) : (
                  <CloudIP expression="thinking" size={32} />
                )}
              </div>

              <div className={`min-w-0 ${isUser ? 'max-w-[85%] items-end' : 'flex-1 items-start'} flex flex-col`}>
                {!isUser && <ChatActivity response={msg} />}
                <div className={`min-w-0 max-w-full p-3 rounded-2xl text-base leading-relaxed ${
                  isUser
                    ? 'bg-primary-100 text-ink rounded-tr-sm'
                    : 'bg-mist text-ink rounded-tl-sm'
                }`}>
                  {isUser && msg.attachments?.map((attachment, index) => <details key={index} className="mb-2 max-w-full text-sm">
                    <summary className="cursor-pointer break-all py-1">附件：{attachment.name}</summary>
                    <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{attachment.text}</p>
                  </details>)}
                  {msg.isStreaming && msg.content.length === 0 ? (
                    <div className="flex gap-1 py-1">
                      {[0, 1, 2].map(i => (
                        <div
                          key={i}
                          className="w-2 h-2 bg-ink/50 rounded-full motion-safe:animate-pulse"
                          style={{ animationDelay: `${i * 0.15}s` }}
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
                        className="text-xs text-ink/40 hover:text-gray-600 flex items-center gap-1"
                        onClick={handleRetryLast}
                      >
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                        重试
                      </button>
                    ) : (
                      <button
                        className="text-xs text-ink/40 hover:text-gray-600 flex items-center gap-1"
                        onClick={() => handleCopy(msg.content)}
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

      <ChatComposer key={questionId} conversationKey={String(questionId)} value={input} onChange={setInput} busy={loading}
        onSend={(text, attachments) => { void sendMessage(text, attachments); }} />

    </div>
  );
}
