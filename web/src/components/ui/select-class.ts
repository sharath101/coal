import { cn } from '@/lib/utils';

/** The look of a plain `<select>` everywhere in the website. */
export const selectClass = cn(
  'h-10 w-full cursor-pointer rounded-[11px] border border-input bg-card px-3 text-sm transition-[border-color,box-shadow] duration-150 outline-none hover:border-foreground/30',
  'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20',
);
