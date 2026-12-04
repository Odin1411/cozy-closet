/**
 * "An AI model is working on it": a twinkling icon, an optional word and three bouncing dots.
 * Put it inside a button that also gets the `ai-busy` class (a moving pastel shimmer + soft glow).
 * With no label it's just the twinkling icon, for small icon buttons like ✨.
 */
export function Thinking({ label, icon = '✨' }: { label?: string; icon?: string }) {
  return (
    <span className="thinking" role="status" aria-label={label ? `${label}…` : 'working…'}>
      <span className="twinkle" aria-hidden>{icon}</span>
      {label && <span>{label}</span>}
      {label && <span className="dots" aria-hidden><i /><i /><i /></span>}
    </span>
  );
}
