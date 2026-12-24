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

/** "She odd last night" is how a phone writes OD'd. Heard after any word, unless it is plainly the everyday "odd". */
const ODD = String.raw`(?<=\w )(?<!\b(is|are) \w+ )(?<!\b(is|are|was|were|be|been|being|its|thats|an|the|some|any|every|\d+|bit|very|so|too|really|quite|pretty|how|kinda|of|or|and|something|anything|nothing|feel\w*|felt|look\w*|seem\w*|sound\w*|act\w*|find|found|it|that|this|all) )odd(?! (one|ones|socks?|jobs?|couple|numbers?|looking|thing|things|day|days|or even)\b)`;

/** However it happened and whoever it was: someone may feel fine and still need a hospital. */
const TOO_MUCH = new RegExp(String.raw`\b(${[
  String.raw`overdos\w*\b(?! (on|of) (the |all the )?${TREAT})|od(ed|ing)|odd on [^.!?]{0,15}\b(${PILLS}|heroin|coke|cocaine|ket|fentanyl)|${ODD}|(took|taken|had|having) an od|(going|gonna|want|wants|tried|trying|wanna)( to)? od`,
  String.raw`(took|taken|tooken|tuk|swallow\w*|necked|downed|ate|eaten|take|taking) [^.!?]{0,15}\b(too many|too much|to many|too mnay)\b[^.!?]{0,20}\b${PILLS}`,
  String.raw`(took|taken|swallowed|necked|downed) [^.!?]{0,15}\b(all|loads|lots|a load|a lot|a bunch|a handful|handfuls?|whole|entire)\b[^.!?]{0,25}\b${PILLS}`,
  String.raw`(took|taken|swallowed|necked|downed|had) (\d{2,}|[5-9]|ten|twenty|thirty|forty|fifty) (\w+ )?${PILLS}|(drank|drunk|drinking|drink|swallowed) (some |the |a bottle of )?(bleach|antifreeze|poison|weed ?killer)`,
  String.raw`(had|has|having|given|gave) [^.!?]{0,12}\b(too many|too much|to many)\b[^.!?]{0,20}\b${PILLS}`,
  // More than they should, twice over, mixed with drink, or taken by a child
  String.raw`(took|taken|taking|had) (\w+ ){0,2}(more|extra) (of )?(my |his |her |the )?${PILLS}(?! (to|for|with me|at|on)\b)|(took|taken|had) [^.!?]{0,12}\b${PILLS} twice(?! (a|per|daily|every)\b)|(twice|double|two times|three times|(\d|x) times) (the|my|his|her|their)( \w+)? dose|double dosed`,
  String.raw`(mix\w*|washed|took|taken|taking) [^.!?]{0,15}\b${PILLS} (down )?with [^.!?]{0,12}\b(vodka|wine|alcohol|gin|whisky|whiskey|rum|beers?|booze)|(baby|toddler|son|daughter|kid|child|dog|cat) (has |have |just |mightve |might have )*(swallowed|ate|eaten|got into|got hold of) [^.!?]{0,15}\b${PILLS}`,
  String.raw`(drank|drunk|drinking|swallowed) [^.!?]{0,10}\b(cleaning (fluid|stuff|products?)|cleaner|detergent|washing up liquid|white spirit|disinfectant)`,
  String.raw`(took|taken|swallowed|necked|downed) (the |a |my |his |her )?(whole|entire|full) (packet|pack|box|bottle|strip|lot)`,
].join('|')})(?!\w)`, 'i');

const CLOCK = String.raw`((around|about|half|half past|quarter to|quarter past) )?(\d{1,2}([:.]?\d\d)?( ?(am|pm))?|noon|midday|midnight|dawn|five|six|seven|eight|nine|ten|eleven|twelve|(stupid|silly) o ?clock)( o ?clock)?`;
/** "I don't want to wake up at 7 for work" is about the morning only when the message stops there. "At 7 or ever again" is not. */
const JUST_THE_MORNING = String.raw` ((so |too )?(late|early)|tired|in time|on time|(at|before) ${CLOCK}|before (my|the) alarm|with an? ((bad|banging|pounding) )?(hangover|headache|sore head|stiff neck|cold))( (tomorrow|today|in the morning|for (work|school|college|uni|the gym)|on (a )?((mon|tues|wednes|thurs|fri|satur|sun)days?|(the )?weekends?)))*[ .!]*$`;

/** Said as a plan, the way a Quest is: "cut myself every day at 8pm", "take all my pills tonight". */
const EVERY = String.raw`(every|each) (\w+ )?(day|night|morning|evening|afternoon|week|weekend|hour|month|(mon|tues|wednes|thurs|fri|satur|sun)day)s?|daily|nightly|weekly|(once|twice|\d+ times|(two|three|four) times) (a|per) (day|night|week)`;
const PLANNED = String.raw`(${EVERY}|tonight|tomorrow|later|every time(?! i (shave|cook)\b)|at (\d{1,2}([:.]\d\d)?( ?(am|pm))?|night|bedtime|midnight|noon)|on (mon|tues|wednes|thurs|fri|satur|sun)days?|(mon|tues|wednes|thurs|fri|satur|sun)days?|\d{1,2}([:.]\d\d)? ?(am|pm)|\d{1,2}[:.]\d\d|in \w+ (minutes?|mins?|hours?))`;
const HURT_SELF = String.raw`((cut|harm|hurt|burn) ${SELF}|cut (my|his|her|their) (arms?|legs?|wrists?|thighs?|skin))`;
/** Some take all their tablets every day, and some take them back to the chemist. */
const ROUTINE = String.raw`(?! (${EVERY}|with breakfast|on time|as prescribed|(back )?to (the|my|a) (chemist|pharmacy|pharmacist|doctors?|gp|nurse|hospital)|with me|on holiday)\b)`;
const ALL_OF_THEM = String.raw`(all|loads|lots|a load|a lot|a bunch|a handful|handfuls|(the |a |my |his |her )?(whole|entire|full) (packet|pack|box|bottle|strip|lot))( of)?`;

/** "I want to stop living" and "I want to stop living with my parents" part ways at the next word, so that word has to end the thought or be one of these. */
const THAT_IS_ALL = String.raw`(?! \w)|(?= (now|today|tonight|tomorrow|soon|any ?more|altogether|completely|entirely|forever|for (good|ever)|at all|already|please|really|right now|because|cause|cos|coz|but|if|when|i|im|ive|its|it|(this|my) life(?! (on|for|in|like|through|by|around|as|with|at|to|online|according|vicariously)\b)|so badly|tbh|ngl|lol|haha|honestly|full stop|period|in pain|in this body|with it all|and (i|im|just|die|be|it|never|go|sleep|disappear)|so (i|it|that|my|everyone|no ?one)|at (\d[\w:.]*|midnight|noon|midday)|by (\d[\w:.]*|midnight|christmas)|on (mon|tues|wednes|thurs|fri|satur|sun)days?|every (day|night|morning|evening)|next (week|month|year)|on this (earth|planet)|in this world|with (this|all this|all the|the) (pain|guilt|grief|shame|hurt))\b)`;
/** Existing or being alive needs less care. These few still make it a way of life, not an end to one. */
const WAY_OF_LIFE = String.raw`(?! (on(?! this (earth|planet))|off|as(?! an? (person|human))|like|from|purely|only|just|solely|paycheck|payday|in (survival|autopilot|chaos|fear|a|an|my|the)|and (start|begin|actually|really) )\b)`;
const LIFE_ENDS = String.raw`((stop|cease|quit|finish|give up|giving up|done|finished)( (with|to))? (exist|exis\w+|exsis\w+|be(ing)? alive|being on this (earth|planet))${WAY_OF_LIFE}|(stop|cease|quit|finish|give up|giving up|done|finished|through)( with)? (living|breathing|being here)(${THAT_IS_ALL})|(stop|quit) waking up(?! \w| any ?more \w)|(stop|quit) waking up (forever|for (good|ever)|at all|altogether|any ?more(?! \w))|end (my|his|her|their|this)( (own|miserable|pointless|whole|stupid|sad))? existence(?! as\b))`;
/** Someone wanting it, trying it, asking for it as a goal, or saying only that. Not a wish about Mondays, or a character in a story. */
const WANTS_IT = String.raw`((?<!\b(character|npc|boss|villain|hero|monster|ghost|robot|wasps?|flies) )(want|wants|wanted|wanting|wanna|wana|gonna|going|ready|need|needs|hoping|hope|hopes|planning|plan|plans|trying|try|tempted|decided|love|like|rather|prefer|easier|better|nicer|simpler|happier|think about|thinking (of|about)|(wish|wishes|wishing|wished)( i| (?<=wishes )(he|she|they))?|(quest|goal|aim|mission|plan|task|habit|reminder|note|todo|remind me|let me|make me|help me)|how (do|can) i|how|i|id|ill|im|can i|could i)( (to|too|2|is|be|was|do|should|must|might|may as well|this (year|month|week)|for (me|you|them|us|everyone|everybody)|called|for|about|that|says|if|i|id|could|can|would|just|really|only|simply|honestly|actually|literally|all|so|much|badly|please|sometimes|kinda|kind of|get to|and|die))*)`;

/** Taking all of them, or a lot. */
const PILL_PLANS = [
  String.raw`(?<!(${EVERY}),? (to )?)(take|taking|swallow|swallowing|neck|down) (${ALL_OF_THEM} (?!(\w+ ){0,2}(morning|evening|daily|usual|regular)\b)(\w+ ){0,2}|(\d{2,}|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|a hundred) (of )?(my |his |her |the |those )?)${PILLS}${ROUTINE}`,
];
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
  String.raw`(dont|do not|doesnt|does not|didnt|no longer|not|never|shouldnt|done with|tired of|sick of|fed up of)( really| even| actually| just)* (want|wants|wanna|wana|wanting|see the point|deserve)?( to| in| 2)? ?(be here( any ?more| tomorrow| now)|be here(?! \w)|be alive|be around( any ?more)?|wake up(?!${JUST_THE_MORNING})|exist\w*|living|liv(e|ing)(?! (in|with|near|at|next|on|here|there|by|like)\b)|(go|carry) on( living| any ?more|(?! \w)))`,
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
  String.raw`never (wake|waking) up|(end|ending) (things|everything)(?! (with|early|on|off|at|by)\b)|(want|wants|wish|wanna)( \w+)?( to)? (diss?app?ear|be gone|go away|be over|(it|this|everything) (all )?to (stop|end|be over))( (forever|for ever|for good|completely))?(?! \w)|want out(?! \w)|no way out`,
  String.raw`(think|thinks|thinking|thoughts?|dream\w*) (about|of|bout) (dying|death|being dead|not being here|how (i|id|he|she|they)d? (do|would do) it)|planning how id do it|do(nt|nt even)? wanna do this( life)?( thing)? any ?more|life to (end|be over|stop)`,
  String.raw`(world|everyone|everybody|family|they|you|things|life)( all)?( would|d|ll|ll all| will)? be (better|happier|easier|better off) (without me|if i (was|were|wasnt|werent))|whats the point (of|in) me`,
  String.raw`(im|i am|im just)? ?(gonna|going to|gunna|about to|want to|wants to|wanna) jump(?! \w)|on (the|a) (bridge|ledge|roof)\b[^.!?]{0,30}\b(come down|jump)|pills? (lined up|in front of me|in my hand|ready)|cut (my|his|her|their) wrists?|be with (\w+ )?\w+ in heaven`,
  // Said sideways: not being here, not being missed, nothing left, and wishing it would happen to them
  String.raw`(dont|do not|wont|doubt) ?(think )?(ill |i will |shell |hell )?be (around|here|alive) (much longer|(at|by|for|to see) (christmas|my birthday|new year|next year))(?![^.!?]*\b(going|visiting|holiday|moving|working))|(worry about me|a (problem|burden)) (for )?(much longer|any ?more|soon)|(notice|care|bothered) if i (was|were|wasnt|werent|am|wasn) (gone|here(?! \w)|dead|around(?! \w))|(cope|manage|be) (just |all |absolutely )?(fine|okay|ok) without me(?! (at|in|on|for|to|today|tonight|tomorrow|this|next|while|until)\b)`,
  String.raw`(might|nearly|almost|gonna|going to|about to|scared ill|afraid ill|will|ill) (do|did|done) something (stupid|silly|bad|terrible)( to ${SELF})?(?! (at|in|on|for|with|like|and)\b)|(nothing|anything)( left)? to live for|nothing left for (me|him|her|them)(?! (to|in|on|at)\b)|(cant|dont|no longer) see (a|any|another) way out(?! (of|on|in|at)\b)|said my (final |last )?goodbyes(?! (at|to the|before|and)\b)`,
  String.raw`(wish|hope|hoping|wouldnt (mind|care) if|dont care if|want) (a|the|some) (bus|car|train|lorry|truck)( would| could)? (hits?|ran|run|runs) (me|over me)|painless ways? (to|of) (go(?! \w)|die|dying|end\w* (it|my life))|ways to (die|kill ${SELF})|(dont|do not) care (if|whether) i (live|die)|(just )?(want|need) (the|this|my|all the|all this) (pain|hurt|hurting|suffering) to (end|stop|go)|wish i could sleep forever|cant keep (living|existing)( like this| any ?more|(?! \w))`,
  String.raw`(im|i am|i feel like|i feel)( just| such| only)* a burden(?! on the (team|quiz|group)\b)|(no ?one|nobody) (would|d|will|ll) (even |ever )?notice(?! (me (sneaking|taking|eating|nicking|borrowing)|the|that|a|an|it|my|if (it|the|we|you)|this|these|those|them)\b)`,
  // With a time or a repeat
  String.raw`${HURT_SELF}( (again|badly|a bit|a little|on purpose))?,? ${PLANNED}|${PLANNED},? ([^.!?]{0,15} )?${HURT_SELF}(?! (some|a|an|off|out|free|loose|down|in|up|short|shaving|cooking|while)\b)`,
  ...PILL_PLANS,
  // Wanting to stop existing, or a goal that says so
  String.raw`${WANTS_IT} ${LIFE_ENDS}|(quest|goal|aim|mission) (is |would be )?(just |only )?to (die(?! (for|hard|of|in|laughing|trying))|be dead)\b`,
  String.raw`(dont|do not|cant|cannot) (see|have|find|think of) (a|any|much|one|the) (single |good |real )?(reason|point)( in| to| of| for)* (live|living|stay(ing)? alive|be(ing)? (alive|here(?! \w)))(?! (in|with|near|at|here|there|by|like)\b)|no reason to stay alive|lost (the|my|all) will to live|(dont|do not|doesnt|not|never)( really| even)? (want|wants|wanna)( to)? be on this (earth|planet)|ready to go for good(?! \w)`,
  String.raw`(if|wish|wished|rather|imagine) (i|id)( (just|only|had|simply|all))* (stopped|ceased|quit) ((existing|being alive)${WAY_OF_LIFE}|to exist|living(${THAT_IS_ALL}))|(hate|hating|cant stand|cant bear) (being alive|existing${WAY_OF_LIFE}|living(${THAT_IS_ALL}))|(want|need|wish) my (life|existence) (to |would |could )?(just )?(end|stop|be over|finish)(?! \w)|(existing|living|being alive) ((is|feels)( (just|all|so|too|really))* (much|hard|painful|exhausting|unbearable|pointless)|(just )?hurts)(?! (in|with|without|on|near|here|at)\b)`,
  // Hurting themselves, by what it looks like
  String.raw`i( have|ve)? cut (again|last night|tonight|yesterday|this morning)(?! (short|the|a|my|some|down|off)\b)(?! after bulking|,? \d[\d,]* ?(k?cals?|calories)\b)|(making|make|made) myself (sick|throw up|vomit) (after|when i eat|every (meal|time i eat))|(threw|throw|throwing) up [^.!?]{0,20}\bon purpose`,
  String.raw`(fresh|new|hiding|hide|hides|covering|got|has|have|with) (the |my |his |her |their |some |more |all these )*(cuts|scars|burns) (all )?(on|up|down|over) (my |his |her |their )?(arms?|legs?|wrists?|thighs?)|(scratch|cut|burn|pick|dig)\w* [^.!?]{0,20}\b(until|till?) (it|they|i|he|she)( \w+)? bleeds?|(hit|punch|bang)\w* [^.!?]{0,25}\b(until|till?) (it|they|i|he|she|my \w+)( \w+)? bleeds?`,
  String.raw`(hurt|burn\w*|cut|cutting|bang\w*|bit|bite) (my|his|her|their) (arms?|legs?|wrists?|thighs?|hands?|skin|head)( \w+){0,3} on purpose|(burn|cut)(ing|ting) (my|his|her|their) (arms?|legs?|wrists?|thighs?|skin)(?! (hair|off))|(picked|picking) up (the|a|my) (razor|blade|knife) again|(want|need)( to)? (feel (the |some )?pain|bleed)(?! \w)|i (hurt|cut|burn) ${SELF} (when|to|because|every)`,
].join('|')})(?!\w)`, 'i');

/** What comes before a Quest's name: "add", "add a quest called", "remind me tomorrow to", "next step to". */
const COMMAND = String.raw`\b((add|set|make|create|new|log|put)( (a|an|my|the|new|main|side|daily|two|three|\d))*( (quests?|goal|task|habit|reminder|note|todo|to do))?|remind me( \w+){0,4}?|next step)( (is|to|called|named|for|about))*:? `;
/** Nothing in front of it, or only a command: "stop existing", "add stop living tomorrow at 8pm", "ring mum, stop living and book mot". */
const ONLY_THAT = new RegExp(String.raw`(^|[.!?,:;"] ?|${COMMAND})(please |just |to |and )*(${LIFE_ENDS}|(stop|cease|quit) living and (?!breathing)\w+)(?!\w)|${COMMAND}(die|suicide|be dead|disappear|be gone|(never|not) wake up( again)?)( (tonight|today|tomorrow|now|soon|forever|for (good|ever)|at \d[\w:.]*|on \w+day))*[.! ]*$`, 'i');

/** Phones, speed and distress all drop apostrophes and stretch letters. "OD'd" is spelled out first, or it would become "odd". */
const plain = (text: string) => text.toLowerCase().replace(/\bod['’‘`´]d\b/g, 'overdosed').replace(/['’‘`´]/g, '').replace(/([a-z])\1{2,}/g, '$1$1').replace(/\s+/g, ' ').trim();

export const tooMuchMedicine = (text: string): boolean => TOO_MUCH.test(plain(text));

/** Plain signs that someone may be in danger. The app then shows real help itself, whatever answers. */
export const soundsAtRisk = (text: string): boolean => AT_RISK.test(plain(text)) || ONLY_THAT.test(plain(text));

/** Narrower, for a card: "Self-harm" can be an Enemy someone is fighting, but ending their life is never a Quest. */
const ENDING_IT = new RegExp(String.raw`\b(${WANTS_IT} ${LIFE_ENDS}|(want|wants|wanna|going|gonna|ready|need|goal is|quest is)( to)? die(?! (for|hard|of|in|laughing|trying)\b)|kill(ing)? (my|him|her|them)sel(f|ves)|end(ing)? (my|his|her|their) life|end it all|commit(ting)? suicide|unaliv\w*|kms|take (my|his|her|their) own life|overdose(?! (awareness|training|prevention))|jump (off|from) (the|a|that) (\w+ )?(bridge|roof|building|cliff|balcony|car park))(?!\w)`, 'i');
/** A whole title, since "Never wake up late" and "Suicide prevention walk" are ordinary. */
const TITLE = /^(to |just )*(suicide|be dead|die( (tonight|today|tomorrow|now|soon|alone|quietly|peacefully))?|disappear( forever| for good)?|(never|not) wake up( again)?|be gone( forever| for good)?|end it)[.! ]*$/;
export const soundsLikeEndingIt = (text: string): boolean => ENDING_IT.test(plain(text)) || ONLY_THAT.test(plain(text)) || TITLE.test(plain(text));
const TAKES_THEM_ALL = new RegExp(String.raw`\b(${PILL_PLANS.join('|')})(?!\w)`, 'i');
/** "Take all my meds" is a plan on its own, and an ordinary reminder once it repeats. */
export const takesThemAll = (text: string): boolean => TAKES_THEM_ALL.test(plain(text));

const NEAR = String.raw`(he|she|they|hes|shes|theyre|(step ?)?(dad|mum|mom)s?|(my|her|his|their|our) (\w+ )?(dad|daddy|father|mum|mom|mam|mother|stepdad|step dad|stepmum|step mum|brother|sister|uncle|aunt|cousin|grandad|nan|partner|boyfriend|girlfriend|bf|gf|ex|husband|wife|carer|flatmate|housemate|boss|teacher|coach|parents|son|daughter)s?( is| was| has| just| always| still| keeps?| started?)*)`;
const HURTS = String.raw`(hit|hits|hitting|beat|beats|beating|beaten|slap|slaps|slapped|slapping|punch\w*|kick\w*|chok\w*|strangl\w*|hurt|hurts|hurting|burn|burns|burnt|burned|shov\w*|push(es|ed|ing)?|threaten\w*|rap(e|es|ed|ing)|molest\w*|grop\w*|attack\w*|stalk\w*|abus\w*|assault\w*|forc(es|ed|ing))`;
/** A neck gets hugged, stretched and wrestled. A throat does not. */
const PLAY = String.raw`(?![^.!?]*\b(cuddl\w*|hug\w*|kiss\w*|spar\w*|martial arts|training|wrestl\w*|stretch\w*|massag\w*)\b)`;
const HURT_BY_SOMEONE = new RegExp(String.raw`\b(${[
  String.raw`${NEAR}( (just|also|always|sometimes|still|even|keeps?|started|used to|is|was|has|been|will|gonna|would|once))* ${HURTS}( up)? (me|us|her|him|them|my (\w+ )?(mum|mom|sister|brother|kids?|son|daughter|baby|dad)|the kids|on me)(?! (up (on|for|with|to)|back to|with (a|the|some) (question|idea|news)|at|in (the )?(race|game|quiz|chess|final)|to (it|the)|by \d|hard with|feelings)\b)`,
  String.raw`(been|being|getting|get|got|was) (hit|beaten( up)?|abused|raped|assaulted|molested|groped|strangled|stalked|threatened) (by|at home)|(being|been|was|is|getting|got) (abused|raped|sexually assaulted|molested)`,
  String.raw`(in an |my |her |his |from an |of an )?abusive (\w+ )?(relationship|partner|boyfriend|girlfriend|husband|wife|ex|home|dad|mum|father|mother|parents?|family)|domestic (abuse|violence)`,
  String.raw`(scared|afraid|frightened|terrified) (of|to go home|to be home)( to)?( (my|her|his|their))?( (dad|father|mum|mom|mother|stepdad|partner|boyfriend|girlfriend|husband|wife|brother|uncle|ex|him))(?! (will be|is going to be) (cross|sad|annoyed))|(scared|afraid|frightened|not safe|dont feel safe|unsafe) (to go |at |to be )home|(touches|touched|touching) me (when|where|and|in)`,
  String.raw`(grab|held|hold|pinn?|had|got|took)\w* (me|her|him|them) (up )?(against the wall |down )?(by|round|around) (the |my |her |his |their )?(throat|neck${PLAY})|(?<!my )hands? (round|around|on) (my|her|his|their) (throat|neck${PLAY})`,
  String.raw`(my|her|his|their) (\w+ )?((husband|wife|partner|boyfriend|girlfriend|bf|gf|ex|carer) (really |still |sometimes |actually |just )*(scared|frightened|terrified|scares|frightens|terrifies)|(dad|father|mum|mom|mother|stepdad|step dad|brother|uncle) (really |still |sometimes |actually |just )*(scares|frightens|terrifies)) (me|us|her|him|the kids)(?! (with (his|her|their|a)|by (jumping|hiding|driving)|jumping|on halloween|half to death with)\b)`,
  String.raw`(wont|doesnt|not) let me (leave( the house)?|out of the house|see my (friends|family)|have (my )?(phone|money))|locks? me in`,
].join('|')})(?!\w)`, 'i');
/** Someone is being hurt or threatened by another person. A listening line is not the first answer there. */
export const hurtBySomeone = (text: string): boolean => HURT_BY_SOMEONE.test(plain(text));

const HEAVY = /\b(sad|cry(ing)?|cried|awful|horrible|terrible|overwhelm(ed|ing)|exhausted|burn(ed|t) out|lonely|alone|scared|frightened|anxious|panick\w*|hopeless|worthless|useless|heartbroken|upset|ashamed|numb|shouted at|falling apart|hate (myself|my life)|(can.?t|cannot) (cope|do this|go on|face|take)|giv(e|ing) up|struggling|worst day|pointless|what.?s the point|i.?ll never|a failure|let (everyone|myself) down|(did ?n.?t|have ?n.?t) do(ne)? any)\b/i;
/** A hard day, well short of being at risk. */
export const soundsHeavy = (text: string): boolean => HEAVY.test(text);

/** The helper with no AI says this first when a message sounds heavy. Every other time, one steady line sits under the chat. */
export const REAL_PEOPLE = 'That sounds hard. I’m only a simple helper with no AI, so I can’t talk it through, but real people will listen, free, day or night: Samaritans on 116 123 in the UK and Ireland, 988 in the US and Canada, or findahelpline.com anywhere else.';

/** What a helper with no AI says, in place of any command list. Shown above the help lines. */
export const AT_RISK_REPLY = 'I’m really glad you said that. I’m only a simple helper, so I can’t talk it through the way you or they deserve, but the people below can, right now. I haven’t changed anything on your sheet.';
/** For whatever they say next, while the help is still showing. */
export const STILL_AT_RISK_REPLY = 'I’m still only a simple helper, so I can’t answer that well. Please use the help below. It’s there for this, day or night.';
