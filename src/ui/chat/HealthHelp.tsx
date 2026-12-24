import type { Help } from '../../domain/emergency';

const EMERGENCY_NUMBERS = <><a href="tel:999">999</a>, <a href="tel:112">112</a>, <a href="tel:911">911</a> or your local emergency number</>;
const NOT_SURE = <>NHS <a href="tel:111">111</a> in the UK, or a doctor</>;

/**
 * CS-164: the app's own help, shown whatever the model says and with no internet. The words come from the NHS pages
 * listed in scripts/health-advice.ts, which holds releases until someone has compared the two again.
 */
export function HealthHelp({ help: { reaction, others } }: { help: Help }) {
  if (!reaction && !others.length) return null;
  return (
    <div className="cs-sheet-chat-help" role="note" aria-label="Get medical help">
      {reaction ? (
        <>
          {reaction === 'now'
            ? <p>This could be a serious allergic reaction, or another emergency. If there’s an adrenaline pen, use it now, even if you’re not sure. Call {EMERGENCY_NUMBERS}. If it could be an allergy, say “anaphylaxis”. Call even if it seems to pass.</p>
            : <p>Watch for signs of a serious allergic reaction, whether it’s from food, a sting, a medicine or you don’t know what: swollen lips, mouth, throat or tongue, trouble breathing or swallowing, wheezing, pale, blue or grey skin or lips, sudden confusion, sleepiness or dizziness, fainting, or a child going floppy. If any of these start, use an adrenaline pen straight away if there is one, call {EMERGENCY_NUMBERS} and say “anaphylaxis”.</p>}
          <p>{reaction === 'now' ? 'Lie' : 'Then lie'} down with legs raised, or sit up if breathing is hard. If pregnant, lie on the left side. Don’t stand or walk. If there’s no change after 5 minutes, use a second pen if there is one. Take out a sting if it’s still in the skin.</p>
        </>
      ) : null}
      {others.includes('overdose') ? (
        <>
          <p><strong>If anyone has had too much medicine, or something harmful, get medical help now, even if they feel fine.</strong> It can take hours or days to show. Call {EMERGENCY_NUMBERS}, or get someone to drive you to A&amp;E.</p>
          <p>Only a little over what the packet says, or not sure it’s harmful? Still ask now: {NOT_SURE}, or Poison Help on <a href="tel:18002221222">1-800-222-1222</a> in the US.</p>
          <p>Don’t make them sick, and don’t give them food or drink. Take the packet with you. If they pass out but are breathing, roll them onto their side. If they’re not breathing, start CPR.</p>
          <p>If it was on purpose, or might have been, whoever took it deserves kindness, not blame. Get medical help first. Then there’s someone to talk to, free, day or night: Samaritans on <a href="tel:116123">116 123</a> in the UK and Ireland, <a href="tel:988">988</a> in the US and Canada, or findahelpline.com anywhere else.</p>
        </>
      ) : null}
      {others.includes('chest') ? (
        <>
          <p>Chest pain can be a heart attack. Call {EMERGENCY_NUMBERS} now if it came on suddenly and isn’t going away, feels tight, heavy or squeezing, spreads to an arm, the neck, jaw, stomach or back, or comes with sweating, feeling sick or light-headed, trouble breathing, or pale, blue or grey skin or lips.</p>
          <p>While you wait, sit and rest, on the floor with knees bent if you can. Take 300mg of aspirin if you have some and aren’t allergic to it. If you have a spray for angina, use it. Don’t drive yourself. If someone stops responding and breathing, start CPR.</p>
          <p>If it comes and goes, or has stopped, still ask {NOT_SURE}.</p>
        </>
      ) : null}
      {others.includes('head') ? (
        <>
          <p>After a knock to the head, call {EMERGENCY_NUMBERS} now if they:</p>
          <ul>
            <li>were knocked out and haven’t woken up, can’t stay awake, or have a fit</li>
            <li>have trouble seeing, hearing, speaking, understanding, walking or balancing, or new numbness or weakness</li>
            <li>are acting differently, such as more irritable or distracted</li>
            <li>have blood coming from an ear, clear fluid from an ear or the nose, bruising behind an ear, or a black eye with no knock to the eye</li>
            <li>have a dent or something stuck in the head</li>
            <li>fell more than 1 metre or 5 stairs, or were hit at speed, such as in a road accident</li>
            <li>are under 1 year old with a bruise, swelling or large cut on the head</li>
          </ul>
          <p>Ask {NOT_SURE}, now if they’re being sick, dizzy or under 5, take blood thinners or have a condition that thins the blood, had been drinking or taking drugs, or anything else worries you. Don’t drive. Have an adult stay with them for 24 hours.</p>
        </>
      ) : null}
      <p>This is general advice, not from a doctor, and I can miss the signs. If you’re worried, get medical help, whether or not I show this.</p>
    </div>
  );
}
