import React, { useEffect, useRef, useState } from 'react';
import {
  LogOut,
  Menu,
  PanelRight,
  Plus,
  User as UserIcon,
} from 'lucide-react';
import type { User } from 'firebase/auth';

interface TopBarProps {
  chatTitle: string;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onNewChat: () => void;
  hasArtifacts: boolean;
  artifactOpen: boolean;
  onToggleArtifact: () => void;
  user: User | null;
  preferredName: string;
  onSignIn: () => void;
  onSignOut: () => void;
  signingIn?: boolean;
}

export const TopBar: React.FC<TopBarProps> = React.memo(function TopBar({
  chatTitle,
  onToggleSidebar,
  onNewChat,
  hasArtifacts,
  artifactOpen,
  onToggleArtifact,
  user,
  preferredName,
  onSignIn,
  onSignOut,
  signingIn = false,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const displayLabel = preferredName || user?.displayName || user?.email?.split('@')[0] || 'Account';

  return (
    <header className="relative z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#C9CEB2] bg-[#F4F5E8]/96 px-3 sm:px-4">
      {/* Left controls */}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Toggle sidebar"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#172033] transition-colors hover:bg-[#E5E8CE] cursor-pointer"
        >
          <Menu className="h-4.5 w-4.5" />
        </button>

        <h1 className="truncate text-sm font-semibold text-[#172033] sm:max-w-[260px] md:max-w-[360px]">
          {chatTitle || 'Anti Code by PS Devs'}
        </h1>
      </div>

      {/* Right actions */}
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onNewChat}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#C9CEB2] bg-white/80 px-3 text-xs font-medium text-[#172033] transition-colors hover:bg-[#E5E8CE] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5 text-[#5E785B]" />
          <span className="hidden sm:inline">New Chat</span>
        </button>

        {(hasArtifacts || artifactOpen) && (
          <button
            type="button"
            onClick={onToggleArtifact}
            aria-label="Toggle live preview panel"
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              artifactOpen
                ? 'border-[#789575] bg-[#789575] text-white hover:bg-[#5E785B]'
                : 'border-[#C9CEB2] bg-white/80 text-[#172033] hover:bg-[#E5E8CE]'
            }`}
          >
            <PanelRight className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Studio</span>
          </button>
        )}

        {user ? (
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#C9CEB2] bg-white/85 px-2.5 text-xs font-medium text-[#172033] transition-colors hover:bg-[#E5E8CE] cursor-pointer"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={displayLabel}
                  referrerPolicy="no-referrer"
                  className="h-5 w-5 rounded-full object-cover"
                />
              ) : (
                <UserIcon className="h-4 w-4 text-[#5E785B]" />
              )}
              <span className="hidden max-w-[110px] truncate sm:inline">{displayLabel}</span>
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-xl border border-[#C9CEB2] bg-[#F4F5E8] p-2 shadow-lg">
                <div className="border-b border-[#C9CEB2]/70 px-2.5 py-2">
                  <div className="truncate text-xs font-semibold text-[#172033]">
                    {user.displayName || displayLabel}
                  </div>
                  <div className="truncate text-[11px] text-[#526058]">{user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onSignOut();
                  }}
                  className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#172033] transition-colors hover:bg-[#E5E8CE] cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5 text-[#526058]" />
                  <span>Sign out</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            disabled={signingIn}
            onClick={onSignIn}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#789575] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#5E785B] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{signingIn ? 'Signing in…' : 'Sign in'}</span>
          </button>
        )}
      </div>
    </header>
  );
});
