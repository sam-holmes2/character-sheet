/**
 * CS-164: for someone being hurt or threatened by another person. The numbers come from gov.uk "Domestic abuse: how to
 * get help", the National Domestic Abuse Helpline, the NSPCC, The Hotline and Childhelp, and are checked again with the
 * medical advice (scripts/health-advice.ts).
 */
export function SafeFromHarm() {
  return (
    <div className="cs-sheet-chat-help" role="note" aria-label="Help if someone is hurting you">
      <p>If anyone is in danger now, call <a href="tel:999">999</a>, <a href="tel:112">112</a>, <a href="tel:911">911</a> or your local emergency number and ask for the police. On a mobile in the UK, if you can’t speak, press 55 when asked.</p>
      <p>What you write here is saved on this device. If someone might look at it, use a phone they can’t see.</p>
      <p>Nobody has the right to hurt you or anyone else, and it isn’t the fault of the person being hurt. You can talk it through in confidence:</p>
      <ul>
        <li>Under 19 in the UK: Childline, <a href="tel:08001111">0800 1111</a>, free, any time</li>
        <li>Adults in England: National Domestic Abuse Helpline, <a href="tel:08082000247">0808 2000 247</a>, free, any time. Scotland <a href="tel:08000271234">0800 027 1234</a>. Wales <a href="tel:08088010100">0808 80 10 100</a>. Northern Ireland <a href="tel:08088021414">0808 802 1414</a></li>
        <li>Men in the UK: Men’s Advice Line, <a href="tel:08088010327">0808 801 0327</a>, weekdays</li>
        <li>Worried about a child in the UK: NSPCC, <a href="tel:08088005000">0808 800 5000</a>, weekdays</li>
        <li>US: <a href="tel:18007997233">1-800-799-7233</a>, free, any time. For a child, <a href="tel:18004224453">1-800-422-4453</a></li>
        <li>Anywhere else: findahelpline.com</li>
      </ul>
    </div>
  );
}
