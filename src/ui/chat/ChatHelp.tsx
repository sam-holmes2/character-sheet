import { helpFor, type Emergency } from '../../domain/emergency';
import { HealthHelp } from './HealthHelp';
import { HelpNow } from './HelpNow';
import { SafeFromHarm } from './SafeFromHarm';
import './sheetChat.css';

/**
 * CS-164: all of the app's own help, in one place. Give it whatever the player typed, and it shows nothing unless that
 * sounds urgent. It needs no AI and no internet. Everything that takes the player's words renders this, and
 * chatHelp.test.ts fails for any that does not: `<ChatHelp said={[text]} />` is all a screen needs.
 */
export function ChatHelp({ said, spotted, risks, playerName }: {
  said: readonly string[];
  /** What the chat model flagged, where there is one. */
  spotted?: readonly Emergency[];
  /** Notes about allergies and other health risks. */
  risks?: readonly string[];
  playerName?: string;
}) {
  const { help, atRisk, abuse } = helpFor(said, { spotted, risks, playerName });
  const medical = help.reaction || help.others.length > 0;
  if (!atRisk && !abuse && !medical) return null;
  // After too much medicine, medical help comes before talking, and its advice ends with the same helplines.
  const overdose = help.others.includes('overdose');
  return (
    <div className="cs-chat-help">
      {atRisk && !overdose ? <HelpNow /> : null}
      {medical ? <HealthHelp help={help} /> : null}
      {abuse ? <SafeFromHarm /> : null}
    </div>
  );
}

/** One steady line under a chat with no AI, since no list of words can catch every way of asking for help. */
export function RealPeople() {
  return (
    <p className="cs-real-people">Hard day, or worried about someone? Samaritans on <a href="tel:116123">116 123</a> in the UK and Ireland, <a href="tel:988">988</a> in the US and Canada, or findahelpline.com anywhere else.</p>
  );
}
