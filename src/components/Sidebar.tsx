import React, { useEffect, useState } from 'react';
import { Check, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { ChatProject } from '../../shared/types.ts';
import { BrandEmblem } from './BrandEmblem.tsx';

interface SidebarProps {
  open: boolean;
  onCloseMobile: () => void;
  chats: ChatProject[];
  activeChatId: string | null;
  onSelectChat: (chatId: string) => void;
  onNewChat: () => void;
  onDeleteChat: (chatId: string) => void;
  preferredName: string;
  onSavePreferredName: (name: string) => void;
  isSignedIn: boolean;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(function Sidebar({
  open,
  onCloseMobile,
  chats,
  activeChatId,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  preferredName,
  onSavePreferredName,
  isSignedIn,
}) {
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(preferredName);

  useEffect(() => {
    setDraftName(preferredName);
  }, [preferredName]);

  const commitName = () => {
    onSavePreferredName(draftName.trim().slice(0, 80));
    setEditingName(false);
  };

  if (!open) return null;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className="fixed inset-0 z-30 bg-[#172033]/25 lg:hidden"
        onClick={onCloseMobile}
        aria-hidden="true"
      />

      <aside className="fixed inset-y-0 left-0 z-40 flex w-[264px] shrink-0 flex-col border-r border-[#C9CEB2] bg-[#F4F5E8] lg:static lg:z-10">
        {/* Brand header */}
        <div className="flex h-14 items-center justify-between border-b border-[#C9CEB2] px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandEmblem size={28} className="rounded-lg shadow-none" />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold text-[#172033]">Anti Code</div>
              <div className="truncate text-[11px] text-[#526058]">by PS Devs</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="rounded-lg p-1.5 text-[#526058] hover:bg-[#E5E8CE] lg:hidden cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* New Chat button */}
        <div className="p-3">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onCloseMobile();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#789575] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#5E785B] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>New Chat</span>
          </button>
        </div>

        {/* History list */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-3">
          <div className="px-2 pb-1.5 text-[11px] font-medium text-[#526058]">
            Recent chats
          </div>

          {chats.length === 0 ? (
            <div className="rounded-xl px-3 py-4 text-xs leading-relaxed text-[#526058]">
              Start a conversation to save your work here.
            </div>
          ) : (
            <ul className="space-y-0.5">
              {chats.map((chat) => {
                const isActive = chat.id === activeChatId;
                return (
                  <li key={chat.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectChat(chat.id);
                        onCloseMobile();
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 pr-9 text-left text-[13px] transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#E5E8CE] font-medium text-[#172033]'
                          : 'text-[#394648] hover:bg-[#E5E8CE]/55'
                      }`}
                    >
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#789575]" />
                      <span className="truncate">{chat.title}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${chat.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteChat(chat.id);
                      }}
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-[#526058] opacity-0 transition-opacity hover:bg-[#C9CEB2]/60 hover:text-[#172033] group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Editable preferred display name */}
        <div className="border-t border-[#C9CEB2] p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#526058]">
            <span>Preferred name</span>
            {!editingName && (
              <button
                type="button"
                onClick={() => setEditingName(true)}
                aria-label="Edit preferred display name"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[#5E785B] hover:bg-[#E5E8CE] cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                {preferredName ? 'Edit' : 'Set'}
              </button>
            )}
          </div>

          {editingName ? (
            <form
              className="mt-1.5 flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                commitName();
              }}
            >
              <input
                type="text"
                autoFocus
                maxLength={80}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Enter your name"
                className="h-8 min-w-0 flex-1 rounded-lg border border-[#C9CEB2] bg-white px-2.5 text-xs text-[#172033] outline-none focus:border-[#789575]"
              />
              <button
                type="submit"
                aria-label="Save preferred name"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#789575] text-white hover:bg-[#5E785B] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
            </form>
          ) : preferredName ? (
            <div className="mt-1 truncate text-sm font-medium text-[#172033]">
              {preferredName}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setEditingName(true)}
              className="mt-1 block w-full truncate text-left text-xs italic text-[#526058]/80 hover:text-[#172033] cursor-pointer"
            >
              Not set — click to add
            </button>
          )}

          <div className="mt-1.5 text-[11px] text-[#526058]">
            {isSignedIn ? 'Synced to your account' : 'Saved locally on this device'}
          </div>
        </div>
      </aside>
    </>
  );
});
