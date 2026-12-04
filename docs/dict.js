// Categories, automatic emoji / category guessing (Finnish), emoji picker set.
export const CATS = [
  { id: "hedelmat", label: "Hedelmät & vihannekset", emoji: "🥦" },
  { id: "leipa",    label: "Leipä & leivonnaiset",   emoji: "🍞" },
  { id: "maito",    label: "Maito, munat & juustot", emoji: "🥛" },
  { id: "liha",     label: "Liha & kala",            emoji: "🥩" },
  { id: "valmis",   label: "Valmisruoka",            emoji: "🍕" },
  { id: "pakaste",  label: "Pakasteet",              emoji: "🧊" },
  { id: "kuiva",    label: "Kuivatuotteet & säilykkeet", emoji: "🥫" },
  { id: "juomat",   label: "Juomat",                 emoji: "🥤" },
  { id: "herkut",   label: "Herkut & naposteltavat", emoji: "🍫" },
  { id: "koti",     label: "Kotitalous & hygienia",  emoji: "🧻" },
  { id: "muu",      label: "Muut",                   emoji: "🛒" },
];
export const CAT = Object.fromEntries(CATS.map((c) => [c.id, c]));
export const DEFAULT_ORDER = CATS.map((c) => c.id);

// [emoji, category, "stem stem ..."]  – matched as substrings of the lowercased name.
// Among all matches the one that ends last wins (the head of a Finnish compound), then the longest.
const RAW = [
  ["🍌", "hedelmat", "banaani"], ["🍎", "hedelmat", "omena"], ["🍐", "hedelmat", "päärynä"],
  ["🍊", "hedelmat", "appelsiini mandariini klementiini"], ["🍋", "hedelmat", "sitruuna limetti"],
  ["🍇", "hedelmat", "rypäle viinirypäle"], ["🍓", "hedelmat", "mansikka"], ["🫐", "hedelmat", "mustikka puolukka karpalo"],
  ["🍒", "hedelmat", "kirsikka"], ["🍑", "hedelmat", "persikka nektariini aprikoosi"], ["🥭", "hedelmat", "mango"],
  ["🍍", "hedelmat", "ananas"], ["🥝", "hedelmat", "kiivi"], ["🍉", "hedelmat", "vesimeloni meloni"],
  ["🥑", "hedelmat", "avokado"], ["🍅", "hedelmat", "tomaatti kirsikkatomaatti"], ["🥒", "hedelmat", "kurkku kesäkurpitsa"],
  ["🥕", "hedelmat", "porkkana"], ["🥔", "hedelmat", "peruna bataatti"], ["🧅", "hedelmat", "sipuli"],
  ["🧄", "hedelmat", "valkosipuli"], ["🥦", "hedelmat", "parsakaali kukkakaali"], ["🥬", "hedelmat", "salaatti pinaatti kaali lehtikaali"],
  ["🌶️", "hedelmat", "chili"], ["🫑", "hedelmat", "paprika"], ["🌽", "hedelmat", "maissi"], ["🍄", "hedelmat", "sieni herkkusieni"],
  ["🍆", "hedelmat", "munakoiso"], ["🎃", "hedelmat", "kurpitsa"], ["🌿", "hedelmat", "persilja basilika tilli korianteri ruohosipuli yrtti"],
  ["🫚", "hedelmat", "inkivääri"], ["🥜", "kuiva", "pähkinä manteli cashew maapähkinä"],

  ["🍞", "leipa", "leipä paahtoleipä sämpylä"], ["🥖", "leipa", "patonki ranskanleipä"], ["🥐", "leipa", "croissant voisilmä pulla korvapuusti"],
  ["🥯", "leipa", "bagel"], ["🫓", "leipa", "tortilla pitaleipä"], ["🍰", "leipa", "kakku leivos"], ["🧁", "leipa", "muffinssi cupcake"],

  ["🥛", "maito", "maito piimä viili jogurtti kefiir rahka kerma smetana kermaviili ranskankerma"],
  ["🧀", "maito", "juusto fetajuusto mozzarella halloumi"], ["🧈", "maito", "voi margariini"], ["🥚", "maito", "kananmuna muna"],

  ["🍗", "liha", "kana broileri kanafile"], ["🥩", "liha", "liha jauheliha nauta sika porsas pihvi file"], ["🥓", "liha", "pekoni kinkku"],
  ["🌭", "liha", "makkara nakki"], ["🐟", "liha", "kala lohi kirjolohi silakka tonnikala"], ["🦐", "liha", "katkarapu"],

  ["🍕", "valmis", "pizza"], ["🍲", "valmis", "keitto"], ["🍱", "valmis", "valmisruoka lasagne ruokasalaatti"], ["🍔", "valmis", "hampurilainen"],

  ["🍦", "pakaste", "jäätelö"], ["🧊", "pakaste", "pakaste pakastemarja"], ["🍟", "pakaste", "ranskalaiset ranskis"],

  ["🍝", "kuiva", "pasta spagetti makaroni"], ["🍜", "kuiva", "nuudeli"], ["🍚", "kuiva", "riisi"], ["🥣", "kuiva", "puuro kaurahiutale myslii murot"],
  ["🥫", "kuiva", "säilyke tomaattimurska tomaattipyree pavut linssi ketsuppi sinappi majoneesi"], ["🌾", "kuiva", "jauho"],
  ["🧂", "kuiva", "suola pippuri mauste"], ["🍯", "kuiva", "hunaja hillo marmeladi"], ["🫒", "kuiva", "oliiviöljy öljy oliivi"], ["🍬", "kuiva", "sokeri"],

  ["☕", "juomat", "kahvi"], ["🫖", "juomat", "tee"], ["🧃", "juomat", "mehu"], ["🥤", "juomat", "limsa kola"], ["💧", "juomat", "vesi kivennäisvesi vichy"],
  ["🍺", "juomat", "olut siideri"], ["🍷", "juomat", "viini"],

  ["🍫", "herkut", "suklaa"], ["🍬", "herkut", "karkki makeinen pastilli"], ["🍪", "herkut", "keksi"], ["🍿", "herkut", "sipsi popcorn chips lastu"], ["🍩", "herkut", "donitsi"],

  ["🧻", "koti", "vessapaperi talouspaperi nenäliina"], ["🧼", "koti", "saippua"], ["🧴", "koti", "shampoo hoitoaine suihkugeeli deodorantti"],
  ["🪥", "koti", "hammastahna hammasharja"], ["🧽", "koti", "pesuaine tiskiaine pyykinpesu astianpesu sieni"], ["🗑️", "koti", "roskapussi"],
  ["🕯️", "koti", "kynttilä"], ["🔋", "koti", "paristo"], ["💡", "koti", "lamppu"], ["👶", "koti", "vaippa"], ["🐱", "koti", "kissanruoka kissanhiekka"],
  ["🐶", "koti", "koiranruoka"], ["🩹", "koti", "laastari"], ["💊", "koti", "lääke särkylääke"],
];
const KW = [];
for (const [emoji, cat, kws] of RAW) for (const kw of kws.split(" ")) KW.push({ kw, emoji, cat });

const cache = new Map();
export function guess(name) {
  const n = name.toLowerCase();
  if (cache.has(n)) return cache.get(n);
  let best = null;
  for (const e of KW) {
    const i = n.indexOf(e.kw);
    if (i < 0) continue;
    const end = i + e.kw.length;
    if (!best || end > best.end || (end === best.end && e.kw.length > best.len)) best = { end, len: e.kw.length, e };
  }
  const r = best ? { emoji: best.e.emoji, cat: best.e.cat } : null;
  cache.set(n, r);
  return r;
}

export const EMOJI_SET = (
  "🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🧄 🧅 🥔 🍠 🍄 🥜 🌰 🍞 🥐 🥖 🫓 🥨 🥯 🥞 🧇 🧀 🍖 🍗 🥩 🥓 🍔 🍟 🍕 🌭 🥪 🌮 🌯 🥙 🧆 🥚 🍳 🥘 🍲 🥣 🥗 🍿 🧈 🧂 🥫 🍱 🍘 🍙 🍚 🍛 🍜 🍝 🍢 🍣 🍤 🦐 🦞 🦀 🐟 🐠 🍦 🍧 🍨 🍩 🍪 🎂 🍰 🧁 🥧 🍫 🍬 🍭 🍮 🍯 🥛 🍼 ☕ 🫖 🍵 🧃 🥤 🧋 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🍾 🧊 💧 " +
  "🧻 🧼 🧴 🪥 🧽 🧹 🪣 🗑️ 🕯️ 🔋 💡 🧦 👶 🐱 🐶 🐦 🐠 🩹 💊 🌸 🌷 🎁 🎈 🛒 ⭐ ❤️"
).split(" ");
