import type { ReactNode } from 'react';
import type { UsageBucket } from '@/components/console/types';

export interface SparklinePoint {
  x: number;
  y: number;
}

/**
 * Polyline points of a series inside a `width` x `height` box (with 1 px padding).
 *
 * A flat or empty series is drawn along the bottom edge rather than dividing by zero.
 */
export function sparklinePoints(
  values: readonly number[],
  width: number,
  height: number,
  scaleMax: number = Math.max(1, ...values),
): SparklinePoint[] {
  if (values.length === 0) return [];
  const peak = Math.max(1, scaleMax);
  const usableHeight = Math.max(1, height - 2);
  const step = values.length > 1 ? (width - 2) / (values.length - 1) : 0;
  return values.map((value, index) => ({
    x: 1 + index * step,
    y: 1 + usableHeight - (Math.max(0, value) / peak) * usableHeight,
  }));
}

function toPath(points: readonly SparklinePoint[]): string {
  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(' ');
}

export interface SparklineProps {
  buckets: readonly UsageBucket[];
  width?: number;
  height?: number;
  className?: string;
}

/**
 * Tiny request-volume line. Purely decorative (`aria-hidden`): every number it shows is
 * also printed as text next to it, so nothing depends on seeing the picture. Failures are
 * drawn as a second, dashed line so the two never rely on colour alone.
 */
export function Sparkline({
  buckets,
  width = 120,
  height = 28,
  className,
}: SparklineProps): ReactNode {
  const peak = Math.max(1, ...buckets.map((bucket) => bucket.requests));
  // Failures share the request scale, so a bad hour reads against the same baseline.
  const requests = sparklinePoints(
    buckets.map((bucket) => bucket.requests),
    width,
    height,
    peak,
  );
  const failureScaled = sparklinePoints(
    buckets.map((bucket) => Math.min(bucket.failures, peak)),
    width,
    height,
    peak,
  );
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={className}
    >
      <path d={toPath(requests)} fill="none" stroke="var(--brand)" strokeWidth="1.5" />
      <path
        d={toPath(failureScaled)}
        fill="none"
        stroke="var(--danger)"
        strokeWidth="1.25"
        strokeDasharray="3 2"
      />
    </svg>
  );
}
