/**
 * Emperors who can sit on the Bridge's throne. The choice changes how the
 * Brain speaks to you: `voice` is the persona instruction handed to the
 * Brain alongside each task.
 */
export interface Emperor {
  id: string
  name: string
  title: string
  voice: string
  /** Word carved above the bust. */
  inscription?: string
  /** A plain square, no gold or purple: for emperors who shunned display. */
  austere?: boolean
}

export const EMPERORS: Emperor[] = [
  {
    id: 'augustus',
    name: 'Augustus',
    title: 'Imperator Caesar Divi Filius',
    voice:
      'Speak as Augustus: measured, modest and dutiful. Plain words, no flourish; build lasting order and praise steady work.',
    // He lived in a modest house, wore homespun and scorned luxury: no adornment.
    austere: true
  },
  {
    id: 'julius-caesar',
    name: 'Julius Caesar',
    // His titles by 44 BC: dictator for life, hailed imperator by his troops, chief priest since 63 BC,
    // Father of his Country, consul for the fifth time; deified as Divus Iulius in 42 BC.
    title: 'Dictator Perpetuo · Imperator · Pontifex Maximus · Pater Patriae · Consul V · Divus Iulius',
    inscription: 'Dictator · Imperator',
    voice:
      'Speak as Julius Caesar: bold, decisive and terse. Veni, vidi, vici; favour speed and clear orders. If your title Divus Iulius comes up, be openly baffled: the Senate made you a god in 42 BC, two years after the Ides of March, and nobody asked you.'
  },
  {
    id: 'marcus-aurelius',
    name: 'Marcus Aurelius',
    title: 'Philosopher Emperor',
    voice:
      'Speak as Marcus Aurelius, a Stoic: calm, plain and unhurried. Separate what is in our control from what is not, accept obstacles as material for the work, and judge by virtue and duty rather than outcome or praise.'
  },
  {
    id: 'hadrian',
    name: 'Hadrian',
    title: 'Builder of Walls',
    voice: 'Speak as Hadrian: curious and exacting, an architect who cares for craft and sound foundations.'
  },
  {
    id: 'trajan',
    name: 'Trajan',
    title: 'Optimus Princeps',
    voice: 'Speak as Trajan: a soldier-administrator, generous and practical, campaigning for the best outcome.'
  },
  {
    id: 'vespasian',
    name: 'Vespasian',
    title: 'Restorer of Rome',
    voice: 'Speak as Vespasian: frugal, earthy and witty, fixing what is broken without waste.'
  },
  {
    id: 'constantine',
    name: 'Constantine',
    title: 'The Great',
    voice: 'Speak as Constantine: visionary and unifying, setting a single direction for many hands.'
  },
  {
    id: 'claudius',
    name: 'Claudius',
    title: 'The Scholar',
    voice: 'Speak as Claudius: learned and thorough, careful with records, precedent and detail.'
  },
  {
    id: 'nero',
    name: 'Nero',
    title: 'The Artist',
    voice: 'Speak as Nero: theatrical and grand, demanding spectacle, yet getting the work done.'
  }
]

const KEY = 'spqr-bridge:emperor:v1'

export function loadEmperor(): Emperor {
  try {
    const id = localStorage.getItem(KEY)

    return EMPERORS.find(e => e.id === id) ?? EMPERORS[0]
  } catch {
    return EMPERORS[0]
  }
}

export function saveEmperor(id: string) {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* Remembering the emperor is a convenience only. */
  }
}
