// Chat context object and hook (the provider lives in ChatContext.tsx).
import { createContext, useContext } from 'react'
import type { ChatEvent, ChatGroup } from '@/lib/chat'

export type Listener = (event: ChatEvent) => void

export interface ChatContextType {
  groups: ChatGroup[]
  groupsLoading: boolean
  connected: boolean
  totalUnread: number
  refreshGroups: () => Promise<void>
  subscribe: (listener: Listener) => () => void
  sendTyping: (groupId: string) => void
  setActiveGroup: (groupId: string | null) => void
  markRead: (groupId: string) => void
}

export const ChatContext = createContext<ChatContextType | null>(null)

export function useChat() {
  const ctx = useContext(ChatContext)
  if (!ctx) throw new Error('useChat must be used within ChatProvider')
  return ctx
}
