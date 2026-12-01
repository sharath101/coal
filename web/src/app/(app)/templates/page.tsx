import { redirect } from 'next/navigation';

/** The template library is part of the Documents page now: each document's form is in its row. */
export default function TemplatesPage() {
  redirect('/documents');
}
