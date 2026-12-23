import { createChangeSignal } from '@/lib/changeSignal'

export const { emit: emitSourcesChanged, subscribe: subscribeSourcesChanged } = createChangeSignal()
