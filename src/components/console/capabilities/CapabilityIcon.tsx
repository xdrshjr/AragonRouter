import type { ReactNode } from 'react';
import { AudioLines, Film, Image as ImageIcon, Images, Music, Video } from 'lucide-react';
import type { CapabilityId } from '@/components/console/capability-types';

const ICONS: Readonly<Record<CapabilityId, typeof ImageIcon>> = {
  ai_image: ImageIcon,
  ai_video: Film,
  tts: AudioLines,
  image_search: Images,
  video_search: Video,
  audio_search: Music,
};

export interface CapabilityIconProps {
  capabilityId: CapabilityId;
  size?: number;
}

/** The glyph of a capability; decorative, the name always sits next to it. */
export function CapabilityIcon({ capabilityId, size = 16 }: CapabilityIconProps): ReactNode {
  const Icon = ICONS[capabilityId];
  return (
    <span
      aria-hidden="true"
      className={
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-md ' +
        'border border-border bg-surface-2 text-muted'
      }
    >
      <Icon size={size} aria-hidden="true" />
    </span>
  );
}
