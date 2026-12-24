import { useState } from 'react';
import type { CardStep } from '../../domain/cardBridge';
import './cardSteps.css';

/** Clipboard API first; embedded views that deny it still allow the selection copy. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

/** A place to go: secure links open with a tap, and anything else (a menu path, a plain http link) stays text. */
function withLinks(where: string) {
  return where.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:)\]])/i).map((part, i) => {
    if (i % 2 === 0) return part;
    const safe = URL.canParse(part) && !new URL(part).username;
    return safe ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part;
  });
}

/** Ops card steps: numbered, one command per step with its own Copy button, and the result to expect. */
export function CardSteps({ steps }: { steps: readonly CardStep[] }) {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (id: string, text: string) => {
    if (!(await writeClipboard(text))) return;
    setCopied(id);
    setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
  };

  return (
    <ol className="cs-card-steps" aria-label="Steps">
      {steps.map((step, i) => (
        <li key={`${i}-${step.title}`} className="cs-card-step">
          <span className="cs-card-step-num" aria-hidden="true">{i + 1}</span>
          <div className="cs-card-step-body">
            <p className="cs-card-step-title">{step.title}</p>
            {step.where ? (
              <div className="cs-card-step-where">
                <span>{withLinks(step.where)}</span>
                <button
                  type="button"
                  onClick={() => void copy(`w${i}`, step.where!)}
                  aria-label={`Copy place for step ${i + 1}`}
                >
                  {copied === `w${i}` ? 'Copied' : 'Copy'}
                </button>
              </div>
            ) : null}
            {step.command ? (
              <div className="cs-card-step-command">
                <code>{step.command}</code>
                <button
                  type="button"
                  onClick={() => void copy(`c${i}`, step.command!)}
                  aria-label={`Copy command for step ${i + 1}`}
                >
                  {copied === `c${i}` ? 'Copied' : 'Copy'}
                </button>
              </div>
            ) : null}
            <p className="cs-card-step-expect">
              <span className="cs-card-step-expect-label">You should see</span> {step.expect}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
