import { ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/cn';
import { usePermissions } from '@/state/auth';
import { useCameraNoticeText } from './api';

/**
 * The camera privacy notice (docs/08-SECURITY-PRIVACY.md §3). It always states the fixed
 * facts of this system — viewing is logged, no audio, no recording — and adds the
 * organization's own notice text when the signed-in user is allowed to read it
 * (`settings:read`).
 */
export function CameraPrivacyNotice({ className }: { className?: string }) {
  const { can } = usePermissions();
  const notice = useCameraNoticeText(can('settings:read'));
  const text = notice.data;

  return (
    <aside
      aria-label="Camera privacy notice"
      className={cn(
        'flex items-start gap-3 rounded-card border border-border bg-info-soft px-4 py-3 text-sm text-info-text',
        className,
      )}
    >
      <ShieldCheck className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">Privacy notice</p>
        {text && <p className="mt-0.5 break-words whitespace-pre-line">{text}</p>}
        <p className="mt-0.5">
          Live video is for safety and security purposes only. Every viewing is logged with your name. Audio
          is not transmitted and nothing is recorded.
        </p>
      </div>
    </aside>
  );
}
