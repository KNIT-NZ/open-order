import type { Metadata } from "next";
import { queryBundledCorpus } from "@/lib/corpus/snapshot-db";
import { bundledCorpusEnabled } from "@/lib/corpus/selector";
import { db } from "@/lib/db";
import { PolicyLayout, SourcesContent } from "@/components/open-order/LaunchNotice";
import { describeStandingOrders } from "@/lib/sources-edition-label";

export const metadata: Metadata = { title: "Sources | Open Order", description: "Indexed editions, source currency and parliamentary attribution." };

export const dynamic = "force-dynamic";

export default async function Page() {
  let standingOrders = "not verified";
  let speakersRulings = "not verified";
  let reconciled = false;
  try {
    const documentsSql = "SELECT corpus, edition, source_checksum FROM public.documents WHERE corpus IN ('standing_orders', 'speakers_rulings') ORDER BY corpus";
    const result = bundledCorpusEnabled()
      ? await queryBundledCorpus<{ corpus: string; edition: string | null; source_checksum: string | null }>(documentsSql)
      : await db.query<{ corpus: string; edition: string | null; source_checksum: string | null }>(documentsSql);
    const so = result.rows.filter((row) => row.corpus === "standing_orders");
    const sr = result.rows.filter((row) => row.corpus === "speakers_rulings");
    if (so.length === 1) {
      const described = describeStandingOrders(so[0].edition, so[0].source_checksum);
      standingOrders = described.label;
      reconciled = described.reconciled;
    }
    if (sr.length === 1 && sr[0].edition === "2023") speakersRulings = "2023 (database edition label)";
  } catch {
    // Do not expose database configuration or make an unsupported currency claim.
  }
  return <PolicyLayout title={"Sources"}><SourcesContent standingOrders={standingOrders} speakersRulings={speakersRulings} reconciled={reconciled} /></PolicyLayout>;
}
