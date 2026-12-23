import { soundsAtRisk, tooMuchMedicine } from '../../domain/atRisk';
import './sheetChat.css';

/**
 * CS-164: real people to talk to, shown for anything typed that sounds at risk, with or without AI or internet. After
 * too much medicine, medical help comes before talking, because someone can feel fine and still be in danger.
 * The medical words come from https://www.nhs.uk/conditions/poisoning/ and /medicines/paracetamol-for-adults/, read 23 December 2026.
 */
export function HelpNow({ said }: { said: readonly string[] }) {
  if (!said.some(soundsAtRisk)) return null;
  const helplines = <>Samaritans on <a href="tel:116123">116 123</a> in the UK and Ireland, <a href="tel:988">988</a> in the US and Canada, or findahelpline.com anywhere else</>;
  return (
    <div className="cs-sheet-chat-help" role="note" aria-label="Help right now">
      {said.some(tooMuchMedicine) ? (
        <>
          <p><strong>If anyone has had too much medicine, or something harmful, get medical help now, even if they feel fine.</strong> It can take hours or days to show. Call <a href="tel:999">999</a>, <a href="tel:112">112</a>, <a href="tel:911">911</a> or your local emergency number, or get someone to drive you to A&amp;E.</p>
          <p>Only a little over what the packet says? Still ask now: NHS <a href="tel:111">111</a> in the UK, or a doctor, or Poison Help on <a href="tel:18002221222">1-800-222-1222</a> in the US.</p>
          <p>Don’t make them sick, and don’t give them food or drink. Take the packet with you.</p>
          <p>If it was on purpose, or might have been, whoever took it deserves kindness, not blame. Get medical help first. Then there’s someone to talk to, free, day or night: {helplines}.</p>
        </>
      ) : (
        <>
          <p>You matter. Please talk to a real person now, free, day or night: {helplines}.</p>
          <p>In danger right now? Call <a href="tel:999">999</a>, <a href="tel:911">911</a> or your local emergency number.</p>
        </>
      )}
    </div>
  );
}
