import { documentHref } from '@coal/shared';
import { redirect } from 'next/navigation';

/**
 * A document has no page of its own any more (P157): it opens in a box over its project, at its
 * step. Links kept from before (a notification, a citation in an earlier chat) still land there.
 */
export default async function DocumentPage({
  params,
}: {
  params: Promise<{ id: string; docId: string }>;
}) {
  const { id, docId } = await params;
  redirect(documentHref(id, docId));
}
