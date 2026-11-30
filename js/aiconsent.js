// Consent belongs to one request. Concurrent readers each ask, one dialog at a time.
let ask;
let asking = Promise.resolve();

export function setAiAsk(fn) { ask = typeof fn === 'function' ? fn : undefined; }

export async function withConsent(send) {
  for (;;) {
    try { return await send({}); }
    catch (err) {
      if (err?.code !== 'claude_failed' || !ask) throw err;
      const fn = ask;
      const answer = asking.then(() => fn(err));
      asking = answer.then(() => {}, () => {});
      const choice = await answer;
      if (choice === 'retry') continue;
      if (choice === 'gemini') return send({ allowGemini: true });
      throw Object.assign(new Error('cancelled'), { code: 'ai_cancel' });
    }
  }
}
