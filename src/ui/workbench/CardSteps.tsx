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

/** Ops card steps: numbered, one command per step with its own Copy button, and the result to expect. */
export function CardSteps({ steps }: { steps: readonly CardStep[] }) {
  const [copied, setCopied] = useState<number | null>(null);

  const copy = async (i: number, command: string) => {
    if (!(await writeClipboard(command))) return;
    setCopied(i);
    setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500);
  };

  return (
    <ol className="cs-card-steps" aria-label="Steps">
      {steps.map((step, i) => (
        <li key={`${i}-${step.title}`} className="cs-card-step">
          <span className="cs-card-step-num" aria-hidden="true">{i + 1}</span>
          <div className="cs-card-step-body">
            <p className="cs-card-step-title">{step.title}</p>
            {step.command ? (
              <div className="cs-card-step-command">
                <code>{step.command}</code>
                <button
                  type="button"
                  onClick={() => void copy(i, step.command!)}
                  aria-label={`Copy command for step ${i + 1}`}
                >
                  {copied === i ? 'Copied' : 'Copy'}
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
