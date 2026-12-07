import { cn } from '@/lib/utils';

/** A person's initial, as their picture. */
export function Initial({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground font-heading text-sm font-bold text-background uppercase',
        className,
      )}
    >
      {name.trim().charAt(0)}
    </span>
  );
}
