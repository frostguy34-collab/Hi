import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';

export const OfflineIndicator: React.FC = React.memo(function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-[#C9CEB2] bg-[#172033] px-3.5 py-2 text-xs font-medium text-[#F4F5E8] shadow-lg"
    >
      <WifiOff className="h-3.5 w-3.5 text-[#E5E8CE]" />
      <span>Offline mode — viewing cached workspace</span>
    </div>
  );
});
