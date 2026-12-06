/** A compact, curated emoji set (no dependency). Each entry carries search keywords. */
export interface EmojiGroup { id: string; label: string; icon: string; emojis: { e: string; k: string }[] }
const g = (id: string, label: string, icon: string, raw: string): EmojiGroup => ({ id, label, icon, emojis: raw.split('|').map((x) => { const [e, k] = x.split(':'); return { e: e!, k: k ?? '' }; }) });

export const EMOJI_GROUPS: EmojiGroup[] = [
  g('smileys', 'Smileys', '😀', '😀:grin happy|😃:smile|😄:laugh|😁:beam|😆:haha|😅:sweat relief|😂:joy lol tears|🤣:rofl|🙂:slight smile|😉:wink|😊:blush|😇:angel|🥰:love hearts|😍:heart eyes|🤩:star struck wow|😘:kiss|😋:yum|😜:silly tongue|🤔:thinking hmm|🤨:skeptical|😐:neutral|😑:expressionless|🙄:eye roll|😏:smirk|😴:sleep|😷:mask sick|🤒:fever|🥳:party celebrate|😎:cool sunglasses|🤓:nerd|😕:confused|😟:worried|😢:cry sad|😭:sob|😤:frustrated|😡:angry|🤯:mind blown|😱:scream shock|🥺:pleading|😬:grimace|🙃:upside down'),
  g('gestures', 'Gestures', '👍', '👍:thumbs up yes like|👎:thumbs down no|👏:clap applause|🙌:raised hands hooray|🙏:pray thanks please|🤝:handshake deal|👋:wave hello|✌️:peace victory|🤞:fingers crossed luck|👌:ok|💪:strong muscle|🤙:call me|👀:eyes look|🧠:brain|✋:stop hand|🫶:heart hands|🤷:shrug|🙋:raise hand question|🤦:facepalm'),
  g('hearts', 'Hearts & symbols', '❤️', '❤️:red heart love|🧡:orange heart|💛:yellow heart|💚:green heart|💙:blue heart|💜:purple heart|🖤:black heart|💯:hundred perfect|✨:sparkles|⭐:star|🌟:glowing star|🔥:fire hot|💥:boom|✅:check done|❌:cross wrong|⚠️:warning|❓:question|❗:exclamation|💡:idea bulb|🔔:bell|📣:megaphone announce|⏰:alarm clock|🚀:rocket launch'),
  g('events', 'Events & work', '🎉', '🎉:party popper celebrate|🎊:confetti|🏆:trophy winner|🥇:gold first|🥈:silver second|🥉:bronze third|🎯:target goal|🎓:graduation|📚:books study|📖:book read|📝:memo note|📅:calendar date|📍:pin location|🎤:microphone speaker|🎧:headphones|💻:laptop code|⌨️:keyboard|🖥️:desktop|📱:phone|🔧:wrench fix|🛠️:tools|🧪:experiment lab|🤖:robot ai|📷:camera photo|🎥:video|📊:chart|📎:paperclip attachment|🔗:link'),
  g('food', 'Food & drink', '☕', '☕:coffee tea|🍕:pizza|🍔:burger|🍟:fries|🍿:popcorn|🍩:donut|🍪:cookie|🎂:cake birthday|🍎:apple|🍌:banana|🥤:drink|🍺:beer|🍽️:meal lunch dinner'),
  g('nature', 'Nature', '🌈', '🌈:rainbow|☀️:sun|🌙:moon|⛅:cloud|🌧️:rain|⚡:lightning|🌸:blossom|🌳:tree|🐶:dog|🐱:cat|🦄:unicorn|🐝:bee|🦋:butterfly'),
];
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '😮', '🙏'];
