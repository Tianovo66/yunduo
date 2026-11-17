/** Application events only: no model-private reasoning or invented tool progress. */
function startChatEvents(res, sessionKey) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const send = event => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    res.flush?.();
  };
  send({ type: 'session', session_key: sessionKey });
  const timer = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) { res.write(': heartbeat\n\n'); res.flush?.(); }
  }, 15000);
  timer.unref?.();
  const close = () => { clearInterval(timer); res.removeListener?.('close', close); res.removeListener?.('finish', close); };
  res.once?.('close', close); res.once?.('finish', close);
  return { send, close };
}
module.exports = { startChatEvents };
