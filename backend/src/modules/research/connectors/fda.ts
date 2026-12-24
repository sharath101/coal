import { type OutsideClient, asArray, asObject, asText, cut } from './client';

/**
 * openFDA: 510(k) clearances, device classes, complaints, recalls and device ids. Nothing calls it
 * now: research looks for papers only, until phase 2 brings products and problems back, counted and
 * explained instead of listed (docs/research.md#the-phases).
 */
export interface FdaRecord {
  kind: 'clearance' | 'classification' | 'adverse_event' | 'recall' | 'device';
  externalId: string;
  title: string;
  detail: string;
  year: string | null;
  /** Built from the record's own number, never taken from what the source sent. */
  url: string;
  snippet: string;
}

const SNIPPET = 600;

/** The words of a query without the operators, which openFDA combines its own way. */
const plainWords = (query: string) =>
  query
    .replace(/[()"]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(AND|OR|NOT)$/i.test(w));

/** The year in a source's date: `2024 Mar`, `2025-02-03`, or openFDA's `20261029`. */
export const yearOf = (text: string): string | null =>
  /^((?:19|20)\d{2})\d{4}$/.exec(text.trim())?.[1] ?? /\b(19|20)\d{2}\b/.exec(text)?.[0] ?? null;

/** What each part of openFDA is searched by: words in its text fields, or an FDA product code. */
const FDA = {
  '510k': {
    path: 'device/510k.json',
    text: ['device_name'],
    code: 'product_code',
    date: 'decision_date',
    sort: 'decision_date:desc',
  },
  classification: {
    path: 'device/classification.json',
    text: ['device_name', 'definition'],
    code: 'product_code',
    date: null,
    sort: null,
  },
  event: {
    path: 'device/event.json',
    text: ['device.generic_name', 'device.brand_name', 'mdr_text.text'],
    code: 'device.device_report_product_code',
    date: 'date_received',
    sort: 'date_received:desc',
  },
  recall: {
    path: 'device/recall.json',
    text: ['product_description', 'reason_for_recall'],
    code: 'product_code',
    date: 'event_date_initiated',
    sort: 'event_date_initiated:desc',
  },
  udi: {
    path: 'device/udi.json',
    text: ['brand_name', 'device_description'],
    code: 'product_codes.code',
    date: 'publish_date',
    sort: null,
  },
} as const;
type FdaDataset = keyof typeof FDA;

/**
 * openFDA's search: every word must appear (in any of the part's text fields), and a word of
 * three capital letters is an FDA product code.
 */
export function openFdaSearch(dataset: FdaDataset, query: string, since: number | null): string {
  const spec = FDA[dataset];
  const clauses = plainWords(query).map((word) => {
    if (/^[A-Z]{3}$/.test(word)) return `${spec.code}:${word}`;
    const w = word.toLowerCase().replace(/[^a-z0-9-]/g, '');
    return `(${spec.text.map((f) => `${f}:${w}`).join(' ')})`;
  });
  if (since && spec.date) {
    const from = dataset === 'event' ? `${since}0101` : `${since}-01-01`;
    const to = dataset === 'event' ? '30000101' : '3000-01-01';
    clauses.push(`${spec.date}:[${from} TO ${to}]`);
  }
  return clauses.join(' AND ');
}

function fdaFound(dataset: FdaDataset, raw: unknown): FdaRecord | null {
  const r = asObject(raw);
  switch (dataset) {
    case '510k': {
      const k = asText(r.k_number);
      if (!/^[KP]\d{6}$/.test(k)) return null;
      return {
        kind: 'clearance',
        externalId: k,
        title: cut(asText(r.device_name), 300),
        detail: asText(r.applicant),
        year: yearOf(asText(r.decision_date)),
        url: `https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfpmn/pmn.cfm?ID=${k}`,
        snippet: `${asText(r.decision_description)}, ${asText(r.decision_date)}. Product code ${asText(r.product_code)}.`,
      };
    }
    case 'classification': {
      const code = asText(r.product_code);
      if (!/^[A-Z]{3}$/.test(code)) return null;
      return {
        kind: 'classification',
        externalId: code,
        title: cut(asText(r.device_name), 300),
        detail: [
          `Class ${asText(r.device_class)}`,
          asText(r.medical_specialty_description),
          asText(r.regulation_number) && `21 CFR ${asText(r.regulation_number)}`,
        ]
          .filter(Boolean)
          .join(' · '),
        year: null,
        url: `https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfPCD/classification.cfm?start_search=1&productcode=${code}`,
        snippet: cut(asText(r.definition), SNIPPET),
      };
    }
    case 'event': {
      const key = asText(r.mdr_report_key);
      if (!/^\d+$/.test(key)) return null;
      const device = asObject(asArray(r.device)[0]);
      const texts = asArray(r.mdr_text).map(asObject);
      const event =
        texts.find((t) => /description of event/i.test(asText(t.text_type_code))) ?? texts[0];
      return {
        kind: 'adverse_event',
        externalId: `MDR ${key}`,
        title: cut(
          `${asText(device.brand_name) || asText(device.generic_name)}: ${asText(r.event_type) || 'report'}`,
          300,
        ),
        detail: asText(device.manufacturer_d_name),
        year: yearOf(asText(r.date_received)),
        url: `https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfmaude/detail.cfm?mdrfoi__id=${key}`,
        snippet: cut(asText(event?.text), SNIPPET),
      };
    }
    case 'recall': {
      const id = asText(r.cfres_id);
      if (!/^\d+$/.test(id)) return null;
      const product = asText(r.product_description).split('\n')[0] ?? '';
      return {
        kind: 'recall',
        externalId: asText(r.product_res_number) || `CFRES ${id}`,
        title: cut(`Recall: ${product}`, 300),
        detail: [asText(r.recalling_firm), asText(r.recall_status)].filter(Boolean).join(' · '),
        year: yearOf(asText(r.event_date_initiated)),
        url: `https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfRES/res.cfm?id=${id}`,
        snippet: cut(asText(r.reason_for_recall), SNIPPET),
      };
    }
    case 'udi': {
      const ids = asArray(r.identifiers).map(asObject);
      const di = asText((ids.find((i) => asText(i.type) === 'Primary') ?? ids[0])?.id);
      if (!/^[A-Za-z0-9+.-]{4,40}$/.test(di)) return null;
      const model = asText(r.version_or_model_number);
      const code = asText(asObject(asArray(r.product_codes)[0]).code);
      return {
        kind: 'device',
        externalId: `DI ${di}`,
        title: cut(`${asText(r.brand_name)}${model ? ` (${model})` : ''}`, 300),
        detail: asText(r.company_name),
        year: yearOf(asText(r.publish_date)),
        url: `https://accessgudid.nlm.nih.gov/devices/${encodeURIComponent(di)}`,
        snippet: cut(
          [
            asText(r.device_description),
            asText(r.commercial_distribution_status),
            code && `Product code ${code}`,
          ]
            .filter(Boolean)
            .join('. '),
          SNIPPET,
        ),
      };
    }
  }
}

export async function searchOpenFda(
  client: OutsideClient,
  args: { query: string; since: number | null; limit: number; signal: AbortSignal },
  datasets: FdaDataset[],
): Promise<FdaRecord[]> {
  const each = Math.max(3, Math.ceil(args.limit / datasets.length));
  const found: FdaRecord[] = [];
  for (const dataset of datasets) {
    const spec = FDA[dataset];
    const url = new URL(`https://api.fda.gov/${spec.path}`);
    if (client.options.openFdaApiKey) url.searchParams.set('api_key', client.options.openFdaApiKey);
    url.searchParams.set('search', openFdaSearch(dataset, args.query, args.since));
    url.searchParams.set('limit', String(each));
    if (spec.sort) url.searchParams.set('sort', spec.sort);
    const results = asArray(asObject(await client.json(url, args.signal)).results);
    for (const r of results) {
      const f = fdaFound(dataset, r);
      if (f) found.push(f);
    }
  }
  return found.slice(0, args.limit);
}
