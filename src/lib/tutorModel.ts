// The Socratic tutor workspace: Electrical Engineering Branch A content (Thévenin
// Experiment 2), the reference toolkit and source passages, and the workspace state.
// Text fields are MathText strings: LaTeX goes between $…$.

export type ReferenceTab = 'toolkit' | 'articles'
export type LockPolicy = 'none' | 'toolkit' | 'articles' | 'both'
export type ExperimentSize = 'normal' | 'larger'
export type FormulaGroup = 'Basics' | 'Networks' | 'Kirchhoff'
export type FormulaFilter = 'All' | FormulaGroup

export interface ExperimentQuestion {
  context: string
  text: string
}

export interface FormulaCard {
  id: string
  group: FormulaGroup
  name: string
  equation: string
  alternate: string | null
  note: string
  keywords: string
}

export interface PassageSpan {
  text: string
  highlight: boolean
}

export type ArticleBlock = { kind: 'heading'; text: string } | { kind: 'paragraph'; spans: Array<PassageSpan> }

export interface TutorArticle {
  id: string
  title: string
  blocks: Array<ArticleBlock>
}

// The article open in the Articles tab: a built-in Branch A source passage, or the
// Wikipedia article of a Concept Node in the graph.
export type ArticleRef = { kind: 'builtin'; id: string } | { kind: 'wikipedia'; title: string }

export interface PendingAttachment {
  id: string
  url: string
  name: string
}

export type TutorMessage =
  | { id: string; role: 'tutor'; text: string; stub: boolean }
  | { id: string; role: 'learner'; text: string; images: Array<PendingAttachment> }

export interface TutorState {
  size: ExperimentSize
  lock: LockPolicy
  tab: ReferenceTab
  sideOpen: boolean
  sideWidth: number
  formulaFilter: FormulaFilter
  formulaQuery: string
  article: ArticleRef
  wireShorted: boolean
  messages: Array<TutorMessage>
  draft: string
  pending: Array<PendingAttachment>
  replyIndex: number
  nextId: number
}

export type TutorAction =
  | { type: 'setSize'; size: ExperimentSize }
  | { type: 'setLock'; lock: LockPolicy }
  | { type: 'selectTab'; tab: ReferenceTab }
  | { type: 'setSideOpen'; open: boolean; tab?: ReferenceTab }
  | { type: 'toggleSide' }
  | { type: 'resizeSide'; width: number; workspaceWidth: number | null }
  | { type: 'setFormulaFilter'; filter: FormulaFilter }
  | { type: 'setFormulaQuery'; query: string }
  | { type: 'openArticle'; article: ArticleRef }
  | { type: 'toggleWire' }
  | { type: 'setDraft'; draft: string }
  | { type: 'attach'; files: Array<{ url: string; name: string }> }
  | { type: 'removeAttachment'; id: string }
  | { type: 'send' }

// ---------- Layout bounds ----------

export const SIDE_DEFAULT_WIDTH = 384
export const SIDE_MIN_WIDTH = 280
export const SIDE_MAX_WIDTH = 680
// Dragging the sidebar narrower than this collapses it to the right-edge rail.
export const SIDE_COLLAPSE_WIDTH = 200
const LEFT_MIN_WIDTH = 360

export function clampSideWidth(width: number, workspaceWidth: number | null): number {
  const max = workspaceWidth === null
    ? SIDE_MAX_WIDTH
    : Math.max(SIDE_MIN_WIDTH, Math.min(SIDE_MAX_WIDTH, workspaceWidth - LEFT_MIN_WIDTH))
  return Math.round(Math.min(Math.max(width, SIDE_MIN_WIDTH), max))
}

const CHAT_MIN_HEIGHT = 120
const EXPERIMENT_MIN_HEIGHT = 96
// The chat handle's height, which sits between the experiment and the chat.
export const CHAT_HANDLE_HEIGHT = 11
// The chat list's vertical padding plus a peek of the message before the latest one.
const CHAT_FIT_EXTRA = 6 + 14 + 34

export interface ChatBounds {
  min: number
  max: number
}

// The chat may grow until only EXPERIMENT_MIN_HEIGHT of the experiment is left; the
// composer and the handle always keep their own height. On a column too short for
// CHAT_MIN_HEIGHT the chat shrinks with it, so the composer stays inside the column.
export function chatBounds(columnHeight: number, composerHeight: number): ChatBounds {
  const available = Math.max(0, columnHeight - composerHeight - CHAT_HANDLE_HEIGHT - EXPERIMENT_MIN_HEIGHT)
  const min = Math.min(CHAT_MIN_HEIGHT, available)
  return { min, max: Math.max(min, available) }
}

export function clampChatHeight(height: number, bounds: ChatBounds): number {
  return Math.round(Math.min(Math.max(height, bounds.min), bounds.max))
}

// A chat height that shows the latest tutor message whole plus a peek of the history
// above it, using at most half the column.
export function fitLatestChatHeight(latestTutorHeight: number | null, columnHeight: number, composerHeight: number): number {
  const bounds = chatBounds(columnHeight, composerHeight)
  const want = (latestTutorHeight ?? 120) + CHAT_FIT_EXTRA
  return clampChatHeight(Math.min(want, columnHeight * 0.5), bounds)
}

// ---------- Content ----------

const VTH = String.raw`$V_{\mathrm{th}}$`
const RTH = String.raw`$R_{\mathrm{th}}$`

export const EXPERIMENT = {
  eyebrow: 'Thévenin equivalents · Experiment 2',
  title: 'Short the terminals',
  statement:
    `A 12 V source drives a 4 Ω resistor into node A; a 12 Ω resistor joins A to B, the 0 V reference. ` +
    `With A–B open the terminals read 9 V, so the model's source is $V_{\\mathrm{th}} = 9\\,\\mathrm{V}$. ` +
    `Now connect a plain wire (0 Ω) from A to B in both circuits.`,
  largerHeading: 'Then put the model to work',
  largerStatement: `Once you have ${RTH}, the model should predict what the real circuit does for any load placed across A–B.`,
}

export const QUESTIONS_NORMAL: Array<ExperimentQuestion> = [
  { context: 'Real circuit', text: 'What current flows through the A–B wire? Say why, not just the number.' },
  { context: 'Model', text: `Write the current through the same wire in terms of ${VTH} and ${RTH}.` },
  {
    context: 'Match',
    text: `The model must behave like the real circuit at A–B. Set your two currents equal and solve for ${RTH}.`,
  },
]

export const QUESTIONS_LARGER: Array<ExperimentQuestion> = [
  {
    context: 'Predict',
    text: 'Remove the wire and connect a 6 Ω load across A–B. Using only the model, predict the load current.',
  },
  {
    context: 'Verify',
    text: 'Find the same load current from the real circuit with node analysis at A. Do the two answers agree to the milliamp?',
  },
  {
    context: 'Power',
    text: 'How much power does the 6 Ω load absorb? Which form of the power formula needs the fewest steps here, and why?',
  },
  {
    context: 'Different view',
    text: 'Replace the 12 V source with a plain wire, then find the resistance looking into A–B. Compare it with your answer to question 3.',
  },
  {
    context: 'Purpose',
    text: 'In one or two sentences: when loads keep changing, why would an engineer rather work with the model than the real circuit?',
  },
]

export const FORMULA_FILTERS: Array<FormulaFilter> = ['All', 'Basics', 'Networks', 'Kirchhoff']

export const FORMULAS: Array<FormulaCard> = [
  {
    id: 'current',
    group: 'Basics',
    name: 'Current',
    equation: String.raw`$I = \dfrac{\Delta Q}{\Delta t}$`,
    alternate: null,
    note: '1 A = 1 C/s. Current into a component equals current out.',
    keywords: 'charge coulomb amp rate flow',
  },
  {
    id: 'ohm',
    group: 'Basics',
    name: "Ohm's law",
    equation: '$V = IR$',
    alternate: String.raw`$I = \dfrac{V}{R}$`,
    note: 'Holds for a whole loop or one resistor. Branch form: $I = (V_a - V_b)/R$.',
    keywords: 'ohm resistance voltage current branch',
  },
  {
    id: 'power',
    group: 'Basics',
    name: 'Power',
    equation: String.raw`$P = VI = I^2 R = \dfrac{V^2}{R}$`,
    alternate: null,
    note: 'Before comparing, name what is held fixed: voltage or current.',
    keywords: 'power watt energy absorb deliver',
  },
  {
    id: 'series',
    group: 'Networks',
    name: 'Series resistance',
    equation: String.raw`$R_{\mathrm{eq}} = R_1 + R_2 + \cdots$`,
    alternate: null,
    note: 'One path: the same current flows through each resistor.',
    keywords: 'series sum equivalent',
  },
  {
    id: 'parallel',
    group: 'Networks',
    name: 'Parallel resistance',
    equation: String.raw`$\dfrac{1}{R_{\mathrm{eq}}} = \dfrac{1}{R_1} + \dfrac{1}{R_2} + \cdots$`,
    alternate: null,
    note: String.raw`Same voltage across each branch. $R_{\mathrm{eq}}$ is below the smallest branch.`,
    keywords: 'parallel reciprocal equivalent branch',
  },
  {
    id: 'divider',
    group: 'Networks',
    name: 'Voltage divider',
    equation: String.raw`$V_2 = V_s \cdot \dfrac{R_2}{R_1 + R_2}$`,
    alternate: null,
    note: 'Two resistors in series with nothing connected across $R_2$.',
    keywords: 'divider ratio series unloaded',
  },
  {
    id: 'kcl',
    group: 'Kirchhoff',
    name: "Kirchhoff's current law",
    equation: String.raw`$\sum I_{\mathrm{in}} = \sum I_{\mathrm{out}}$`,
    alternate: null,
    note: 'At any node. Check it before assigning a branch current.',
    keywords: 'kcl node junction current conservation',
  },
  {
    id: 'kvl',
    group: 'Kirchhoff',
    name: "Kirchhoff's voltage law",
    equation: String.raw`$\sum V = 0$`,
    alternate: null,
    note: 'Around any closed loop, one loop at a time: rises and drops cancel.',
    keywords: 'kvl loop mesh rise drop',
  },
]

export function filterFormulas(formulas: Array<FormulaCard>, filter: FormulaFilter, query: string): Array<FormulaCard> {
  const q = query.trim().toLowerCase()
  return formulas.filter(
    (f) =>
      (filter === 'All' || f.group === filter) &&
      (!q || [f.name, f.keywords, f.group, f.note].join(' ').toLowerCase().includes(q)),
  )
}

const p = (...spans: Array<string | [string]>): ArticleBlock => ({
  kind: 'paragraph',
  spans: spans.map((s) => (typeof s === 'string' ? { text: s, highlight: false } : { text: s[0], highlight: true })),
})
const h = (text: string): ArticleBlock => ({ kind: 'heading', text })

export const BUILTIN_ARTICLES: Array<TutorArticle> = [
  {
    id: 'thevenin',
    title: "Thévenin's theorem",
    blocks: [
      p(
        "In direct-current circuit theory, Thévenin's theorem for linear electrical networks states that ",
        [`any combination of voltage sources, current sources, and resistors with two terminals is electrically equivalent to a single voltage source ${VTH} in series with a single resistance ${RTH}.`],
      ),
      p(
        'The theorem was independently derived in 1853 by the German scientist Hermann von Helmholtz and in 1883 by Léon Charles Thévenin, an electrical engineer with France\'s national Postes et Télégraphes telecommunications organization.',
      ),
      h('Calculating the equivalent'),
      p(
        `The equivalent circuit is a voltage source with voltage ${VTH} in series with a resistance ${RTH}. `,
        [`The Thévenin-equivalent voltage ${VTH} is the open-circuit voltage at the output terminals of the original circuit.`],
        ' When calculating it, the voltage-divider principle is often useful, by declaring one terminal to be the reference and the other terminal to be at the potential being measured.',
      ),
      p(
        'The equivalent resistance is the resistance measured across points A and B looking back into the circuit. It can be found in more than one way, and each must agree with the others, because the equivalent circuit is required to reproduce the original at its terminals under every load.',
      ),
      h('Practical limitations'),
      p(
        'Many circuits are only linear over a certain range of values, so the Thévenin equivalent is valid only within this linear range. The equivalent has an equivalent I–V characteristic only from the point of view of the load.',
      ),
    ],
  },
  {
    id: 'short',
    title: 'Short circuit',
    blocks: [
      p(
        ['A short circuit is an electrical circuit that allows a current to travel along an unintended path with no or very low electrical impedance.'],
        ' This results in an excessive current flowing through the circuit.',
      ),
      p('The opposite of a short circuit is an open circuit, which is an infinite resistance between two nodes.'),
      h('Characteristics'),
      p(
        'A short circuit is an abnormal connection between two nodes of an electric circuit intended to be at different voltages. ',
        ['In circuit analysis, a short circuit is defined as a connection between two nodes that forces them to be at the same voltage.'],
        ' In an ideal short circuit, this means there is no resistance and thus no voltage drop across the short.',
      ),
      p(
        'In real circuits, the result is a connection with almost no resistance. In such a case, the current is limited only by the rest of the circuit.',
      ),
    ],
  },
  {
    id: 'ohm',
    title: "Ohm's law",
    blocks: [
      p(
        ["Ohm's law states that the electric current through a conductor between two points is directly proportional to the voltage across the two points."],
        ' Introducing the constant of proportionality, the resistance, one arrives at the three mathematical equations used to describe this relationship.',
      ),
      p(
        "In this formulation, $I$ is the current through the conductor, $V$ is the voltage measured across the conductor and $R$ is the resistance of the conductor. More specifically, Ohm's law states that the $R$ in this relation is constant, independent of the current.",
      ),
      h('Circuit analysis'),
      p(
        "In circuit analysis, the law is applied to each resistor in turn, alongside Kirchhoff's laws, to relate the branch currents to the node voltages.",
      ),
    ],
  },
]

// A photo of the learner's handwritten Experiment 1 working, shown in the seed conversation.
const HANDWRITTEN_OPEN_CIRCUIT =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150" viewBox="0 0 300 150">' +
      '<rect width="300" height="150" fill="#fbfaf4"/>' +
      [30, 58, 86, 114, 142].map((y) => `<line x1="0" x2="300" y1="${y}" y2="${y}" stroke="#d7e3ee"/>`).join('') +
      '<line x1="22" x2="22" y1="0" y2="150" stroke="#f0c4c4"/>' +
      '<g font-family="Bradley Hand, Segoe Print, Comic Sans MS, cursive" font-size="15" fill="#25324a">' +
      '<text x="30" y="25">open A–B: no current in 12Ω?</text>' +
      '<text x="30" y="53">no wait — 4Ω &amp; 12Ω in series</text>' +
      '<text x="30" y="81">V_AB = 12 · 12/(4+12)</text>' +
      '<text x="30" y="109">= 9 V  ✓</text>' +
      '</g></svg>',
  )

const tutor = (id: string, text: string): TutorMessage => ({ id, role: 'tutor', text, stub: false })
const learner = (id: string, text: string, images: Array<PendingAttachment> = []): TutorMessage => ({
  id,
  role: 'learner',
  text,
  images,
})

const SEED_MESSAGES: Array<TutorMessage> = [
  tutor('seed-1', 'Before any numbers: what is a Thévenin model for? Put it in your own words.'),
  learner('seed-2', 'A simpler circuit that acts the same as the real one, at least from the two terminals.'),
  tutor(
    'seed-3',
    `Right. So ${VTH} and ${RTH} aren't parts you find inside the real circuit. They are two numbers we choose so the model matches the real circuit at A–B.\n\n` +
      'Two unknowns means we need two experiments. Experiment 1: leave A–B open. What voltage appears across A–B?',
  ),
  learner('seed-4', 'Worked it out on paper:', [
    { id: 'seed-4-photo', url: HANDWRITTEN_OPEN_CIRCUIT, name: 'Handwritten Experiment 1 working' },
  ]),
  tutor(
    'seed-5',
    'Good catch on your first line. With A–B open, the 4 Ω and 12 Ω carry the same current, so it\'s a divider. ' +
      `Both circuits must read 9 V open, which fixes $V_{\\mathrm{th}} = 9\\,\\mathrm{V}$.`,
  ),
  learner('seed-6', 'So the open test only pins down V_th. We need another test that brings R_th into it.'),
  tutor(
    'seed-7',
    'Exactly. Experiment 2: connect a plain wire straight from A to B.\n\n' +
      'Start with question 1. In the real circuit, what current flows through that wire, and why?',
  ),
]

// The live tutor agent is not wired yet, so a sent message gets one of these replies,
// marked `stub` so the chat says so.
export const STUB_REPLIES = [
  'Say why before the number. Once a 0 Ω wire joins A and B, what voltage is left across the 12 Ω?',
  `Now set the real circuit aside. In the model, the wire sits across ${VTH} and ${RTH} in series. What current does that give?`,
  'Both experiments have to agree at A–B. Write the equation that sets your two currents equal, then solve it.',
  'Check your answer by substitution: plug it back into the model. Does the short-circuit current match the real one?',
]
export const STUB_IMAGE_REPLY =
  'Thanks, I can see your work. Talk me through the step where the wire enters: what does it do to the 12 Ω?'

// ---------- State ----------

export function isTabLocked(lock: LockPolicy, tab: ReferenceTab): boolean {
  return lock === 'both' || lock === tab
}

export function createInitialTutorState(
  stored: { tab?: ReferenceTab; sideWidth?: number; sideOpen?: boolean } = {},
): TutorState {
  return {
    size: 'normal',
    lock: 'none',
    tab: stored.tab ?? 'toolkit',
    sideOpen: stored.sideOpen ?? true,
    sideWidth: clampSideWidth(stored.sideWidth ?? SIDE_DEFAULT_WIDTH, null),
    formulaFilter: 'All',
    formulaQuery: '',
    article: { kind: 'builtin', id: BUILTIN_ARTICLES[0].id },
    wireShorted: true,
    messages: SEED_MESSAGES,
    draft: '',
    pending: [],
    replyIndex: 0,
    nextId: 1,
  }
}

function send(state: TutorState): TutorState {
  const text = state.draft.trim()
  if (!text && state.pending.length === 0) { return state }
  const imageOnly = !text
  const reply = imageOnly ? STUB_IMAGE_REPLY : STUB_REPLIES[state.replyIndex % STUB_REPLIES.length]
  return {
    ...state,
    messages: [
      ...state.messages,
      { id: `m${state.nextId}`, role: 'learner', text, images: state.pending },
      { id: `m${state.nextId + 1}`, role: 'tutor', text: reply, stub: true },
    ],
    draft: '',
    pending: [],
    replyIndex: imageOnly ? state.replyIndex : state.replyIndex + 1,
    nextId: state.nextId + 2,
  }
}

export function tutorReducer(state: TutorState, action: TutorAction): TutorState {
  switch (action.type) {
    case 'setSize':
      return { ...state, size: action.size }
    case 'setLock':
      return { ...state, lock: action.lock }
    case 'selectTab':
      return { ...state, tab: action.tab, sideOpen: true }
    case 'setSideOpen':
      return { ...state, sideOpen: action.open, tab: action.tab ?? state.tab }
    case 'toggleSide':
      return { ...state, sideOpen: !state.sideOpen }
    case 'resizeSide':
      return { ...state, sideWidth: clampSideWidth(action.width, action.workspaceWidth) }
    case 'setFormulaFilter':
      return { ...state, formulaFilter: action.filter }
    case 'setFormulaQuery':
      return { ...state, formulaQuery: action.query }
    case 'openArticle':
      return { ...state, article: action.article, tab: 'articles', sideOpen: true }
    case 'toggleWire':
      return { ...state, wireShorted: !state.wireShorted }
    case 'setDraft':
      return { ...state, draft: action.draft }
    case 'attach': {
      const added = action.files.map((f, i) => ({ id: `a${state.nextId + i}`, url: f.url, name: f.name }))
      return { ...state, pending: [...state.pending, ...added], nextId: state.nextId + added.length }
    }
    case 'removeAttachment':
      return { ...state, pending: state.pending.filter((a) => a.id !== action.id) }
    case 'send':
      return send(state)
  }
}
