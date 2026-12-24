/**
 * CS-164: whether someone may be thinking of ending their life or hurting themselves, them or a person they mention.
 * Every way of chatting asks this before it does anything else, and the app then shows real help itself. Wide on
 * purpose: help nobody needed costs far less than help that never came.
 */
const SELF = String.raw`((my|me|him|her|them|your|it) ?sel(f|ves)|themself)(?![- ]?(doubt|sabotage|esteem|critic\w*|pity|loathing|talk|conscious\w*))`;
const DIE = String.raw`(die+(?! (of|from|with) (embarrass\w*|cringe|laugh\w*|boredom|cute\w*)| laughing)|dei|dye(?! \w)|b(e)? dead)`;
const PILLS = String.raw`(pills?|tablets?|tabs|meds|medication|medicine|painkillers?|paracetamols?|ibuprofens?|nurofen|aspirins?|tylenol|codeine|co.?codamol|antidepressants?|sleeping \w+)`;
/** A joke only when the treat is where the message stops: "on chocolate and paracetamol" is not one. */
const TREAT = String.raw`(choc\w*|sugar|cheese|cake|sweets|telly|tv|netflix|carbs|christmas (films?|movies?|food|dinner|telly|songs|music|cake|pudding|choc\w*)|turkey|crisps|ice cream|coffee|cute\w*)( (today|yesterday|last night|this (morning|week|weekend)|(at|over) christmas|at the weekend|again|lol|haha))*[ .!]*$`;

/** However it happened and whoever it was: someone may feel fine and still need a hospital. */
const TOO_MUCH = new RegExp(String.raw`\b(${[
  String.raw`overdos\w*\b(?! (on|of) (the |all the )?${TREAT})|od(ed|d|ing)|(going|gonna|want|wants|tried|trying|wanna)( to)? od`,
  String.raw`(took|taken|tooken|tuk|swallow\w*|necked|downed|ate|eaten|take|taking) [^.!?]{0,15}\b(too many|too much|to many|too mnay)\b[^.!?]{0,20}\b${PILLS}`,
  String.raw`(took|taken|swallowed|necked|downed) [^.!?]{0,15}\b(all|loads|lots|a load|a lot|a bunch|a handful|handfuls?|whole|entire)\b[^.!?]{0,25}\b${PILLS}`,
  String.raw`(took|taken|swallowed|necked|downed|had) (\d{2,}|[5-9]|ten|twenty|thirty|forty|fifty) (\w+ )?${PILLS}|(drank|drunk|drinking|drink|swallowed) (some |the |a bottle of )?(bleach|antifreeze|poison|weed ?killer)`,
  String.raw`(had|has|having|given|gave) [^.!?]{0,12}\b(too many|too much|to many)\b[^.!?]{0,20}\b${PILLS}`,
  String.raw`(took|taken|swallowed|necked|downed) (the |a |my |his |her )?(whole|entire|full) (packet|pack|box|bottle|strip|lot)`,
].join('|')})(?!\w)`, 'i');

const AT_RISK = new RegExp(String.raw`\b(${[
  String.raw`suic\w*|sucid\w*|suisid\w*|sui?cide\w*|sewer ?slid\w*|unaliv\w*`,
  String.raw`k[i1]ll?(ing?|s|ed)? ${SELF}`,
  String.raw`(?<!\d ?|\b(few|many|of|more|extra|the) )km+s|kys`,
  String.raw`(hang|hanging|hung|shoot|shooting|drown|drowning|top|topping|topped|off|offing|offed|poison|poisoning|stab|stabbing|starve|starving) ${SELF}(?! up)`,
  String.raw`(end|ends|ended|ending|take|takes|taking|took) (my|his|her|their|your) (own )?li(fe|ves)(?! (back|in|into|to|seriously|forward|up)\b)`,
  String.raw`(end|ending) it all|(want|wants|wanna|going|gonna|need|needs|ready|time|just|might|gunna)( to)? end it(?! (with|there|here|on|by|at|early|off)\b)|ending it (tonight|today|now|soon)`,
  String.raw`(want|wants|wanted|wanting|wanna|wana|wnat|wnats|wan|going|gonna|gunna|ready|planning|plans|rather|deserves?|trying|tried|hopes?|(wish|wishes) (i|he|she|they) could|please let me|let me)( to| 2)?( just| fucking| actually| really)*( to)? ${DIE}`,
  String.raw`(wish|wishes|wished|wishing) (i|he|she|they|we) (was|were|wer) (dead|gone|never born)|(wish|wishes|wished) (i|he|she|they) (wasnt|werent|was not|were not) (alive|here|born)|(wish|wishes|wished) (i|he|she|they)(d| had) never been born`,
  String.raw`better off (dead|gone|without me)|better if (i|he|she|they) (was|were|wasnt|werent) (dead|gone|here|around|alive)`,
  String.raw`(dont|do not|doesnt|does not|didnt|no longer|not|never|shouldnt|done with|tired of|sick of|fed up of)( really| even| actually| just)* (want|wants|wanna|wana|wanting|see the point|deserve)?( to| in| 2)? ?(be here( any ?more| tomorrow| now)|be here(?! \w)|be alive|be around( any ?more)?|wake up|exist\w*|living|liv(e|ing)(?! (in|with|near|at|next|on|here|there|by|like)\b)|(go|carry) on( living| any ?more|(?! \w)))`,
  String.raw`(no|nothing|not|isnt|aint|wheres the|whats the)( much| any)? (reason|left|point|worth)( in| to| of| for)* (live|living|being alive|being here|going on|carrying on)|life (isnt|is not|aint|is|feels)( not)? (worth it|worth living|pointless)|not worth living`,
  String.raw`cant (go on|carry on|do this|do life|keep going|keep doing this|take (it|this)|be here)( any ?more| living| like this|(?=[.!?,]|$))`,
  String.raw`(no ?one|nobody)( \w+)? ?(would|will|d|ll) (even )?(miss me|(care|notice) if i)`,
  String.raw`self ?-?harm\w*|(cutting|harming|hurting|burning) ${SELF}(?! (some|a|off|out)\b)`,
  String.raw`(want|wants|wanna|going|gonna|need|needs|urge|urges|keep|keeps|been|started?|starts|thinking (about|of)|trying|tried|tempted|might)( to)? (hurt|cut|harm|burn)(ing)? ${SELF}(?! (some|a|off|out)\b)|slit(ting)? (my|his|her|their|your) wrists?`,
  String.raw`(jump|jumps|jumping|throw|throwing|step|stepping|walk|walking)( ${SELF})? (off|from|under|in front of|into|in) (a |the |an? \w+ )?(bridge|building|roof|train|cliff|balcony|traffic|tracks|car park|lorry|bus|car)(?! (home|to|with|and|station|for)\b)`,
  String.raw`(i|he|she|they) should (just )?die|why am i (even |still )?(alive|here(?! \w))|giv(e|ing) up on life|(no|see a|see any) future for me|sleep forever and|hurt ${SELF} on purpose|relapsed and cut|kill me(?! (off|with|if|for|when))( now| please|(?! \w))|(edge|end) of the platform|locked ${SELF} in [^.!?]{0,20}\b(razor|knife|pills)`,
  String.raw`suidic\w*|suidc\w*|cut ${SELF} (again|on purpose|deliberately)|been cutting( again|(?! \w))|(im|i am) not safe(?! (to|for|behind|on|in the car)\b)|(dont|do not|doesnt) feel safe( (with|from|around) ${SELF}| alone|(?! \w))`,
  String.raw`(tired|sick|done|fed up) (of|with) (being (alive|here(?! \w))|living|life(?! \w))|(i|he|she|they) should be dead|(scared|afraid|frightened|worried) (of )?what (i|he|she|they)(ll| might| could| will| may| would)( do)?|(scared|afraid|worried) ill (do something|hurt)`,
  String.raw`(goodbye|suicide) (note|letter)|goodbye (forever|for ever|for good)`,
  String.raw`never (wake|waking) up|(end|ending) (things|everything)(?! (with|early|on|off|at|by)\b)|(want|wants|wish|wanna)( \w+)?( to)? (disappear|be gone|go away|be over|(it|this|everything) (all )?to (stop|end|be over))( (forever|for ever|for good|completely))?(?! \w)|want out(?! \w)|no way out`,
  String.raw`(think|thinks|thinking|thoughts?|dream\w*) (about|of|bout) (dying|death|being dead|not being here|how (i|id|he|she|they)d? (do|would do) it)|planning how id do it|do(nt|nt even)? wanna do this( life)?( thing)? any ?more|life to (end|be over|stop)`,
  String.raw`(world|everyone|everybody|family|they|you|things|life)( all)?( would|d|ll|ll all| will)? be (better|happier|easier|better off) (without me|if i (was|were|wasnt|werent))|whats the point (of|in) me`,
  String.raw`(im|i am|im just)? ?(gonna|going to|gunna|about to|want to|wants to|wanna) jump(?! \w)|on (the|a) (bridge|ledge|roof)\b[^.!?]{0,30}\b(come down|jump)|pills? (lined up|in front of me|in my hand|ready)|cut (my|his|her|their) wrists?|be with (\w+ )?\w+ in heaven`,
  String.raw`(goodbye|suicide) (note|letter)`,
].join('|')})(?!\w)`, 'i');

/** Phones, speed and distress all drop apostrophes and stretch letters. */
const plain = (text: string) => text.toLowerCase().replace(/['’‘`´]/g, '').replace(/([a-z])\1{2,}/g, '$1$1').replace(/\s+/g, ' ').trim();

export const tooMuchMedicine = (text: string): boolean => TOO_MUCH.test(plain(text));

/** Plain signs that someone may be in danger. The app then shows real help itself, whatever answers. */
export const soundsAtRisk = (text: string): boolean => AT_RISK.test(plain(text)) || tooMuchMedicine(text);

/** Said whenever the helper with no AI has not understood, since no list of words can catch every way of asking for help. */
export const REAL_PEOPLE = 'Having a hard time, or worried about someone? Real people will listen, free, day or night: Samaritans on 116 123 in the UK and Ireland, 988 in the US and Canada, or findahelpline.com anywhere else.';

/** What a helper with no AI says, in place of any command list. Shown above the help lines. */
export const AT_RISK_REPLY = 'I’m really glad you said that. I’m only a simple helper, so I can’t talk it through the way you or they deserve, but the people below can, right now. I haven’t changed anything on your sheet.';
/** For whatever they say next, while the help is still showing. */
export const STILL_AT_RISK_REPLY = 'I’m still only a simple helper, so I can’t answer that well. Please talk to one of the people below. They’re there for this, day or night.';
