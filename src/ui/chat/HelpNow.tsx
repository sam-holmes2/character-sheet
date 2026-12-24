import './sheetChat.css';

/** Real people to talk to, for someone who may be thinking of ending their life or hurting themselves. Use ChatHelp. */
export function HelpNow() {
  return (
    <div className="cs-sheet-chat-help" role="note" aria-label="Help right now">
      <p>You matter. Please talk to a real person now, free, day or night: Samaritans on <a href="tel:116123">116 123</a> in the UK and Ireland, <a href="tel:988">988</a> in the US and Canada, or findahelpline.com anywhere else.</p>
      <p>In danger right now? Call <a href="tel:999">999</a>, <a href="tel:911">911</a> or your local emergency number.</p>
    </div>
  );
}
