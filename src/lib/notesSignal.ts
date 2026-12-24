import { createChangeSignal } from '@/lib/changeSignal'

export const { emit: emitNotesChanged, subscribe: subscribeNotesChanged } = createChangeSignal()
