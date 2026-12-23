import {
  confirmWhatsAppLink,
  endWhatsAppLink,
  getMyWhatsApp,
  getPhone,
  getWhatsAppSetup,
  passTheDay,
  putWhatsAppSetup,
  sendFromPhone,
  startWhatsAppLink,
  updateMyWhatsApp,
} from '@coal/shared';
import { implement } from '../../core/http/endpoint';
import { chooseMessages, confirmLink, myWhatsApp, personOfLink, startLink, unlink } from './links';
import { passADay, phoneOf, sendFromMadeUpPhone } from './phone';
import { welcome } from './receive';
import { saveWhatsAppSettings, whatsappSetup } from './settings';

export const whatsappRoutes = [
  implement(getMyWhatsApp, ({ deps, actor }) => myWhatsApp(deps, deps.db, actor.userId)),

  implement(startWhatsAppLink, ({ deps, ctx, actor }) => startLink(deps, ctx, actor), {
    rateLimit: () => ({ max: 20, timeWindow: '1 minute' }),
  }),

  implement(confirmWhatsAppLink, async ({ deps, ctx, actor }) => {
    const link = await confirmLink(deps, ctx, actor);
    const person = await personOfLink(deps, link, ctx.requestId);
    if (person) await welcome(deps, person);
    return myWhatsApp(deps, deps.db, actor.userId);
  }),

  implement(endWhatsAppLink, async ({ deps, ctx, actor }) => {
    await unlink(deps, ctx, actor, 'person');
    return myWhatsApp(deps, deps.db, actor.userId);
  }),

  implement(updateMyWhatsApp, async ({ deps, ctx, actor, body }) => {
    await chooseMessages(deps, ctx, actor, body);
    return myWhatsApp(deps, deps.db, actor.userId);
  }),

  // What each role gets: the admin's (docs/whatsapp-messages.md#what-the-admin-sets).
  implement(getWhatsAppSetup, ({ deps }) => whatsappSetup(deps, deps.db)),

  implement(putWhatsAppSetup, ({ deps, ctx, actor, body, ifMatch }) =>
    saveWhatsAppSettings(deps, ctx, actor, body, ifMatch),
  ),

  implement(getPhone, ({ deps, actor }) => phoneOf(deps, actor)),

  implement(sendFromPhone, ({ deps, actor, body }) => sendFromMadeUpPhone(deps, actor, body), {
    rateLimit: () => ({ max: 60, timeWindow: '1 minute' }),
  }),

  implement(passTheDay, ({ deps, actor }) => passADay(deps, actor)),
];
