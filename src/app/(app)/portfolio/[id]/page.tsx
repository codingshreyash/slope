import { notFound } from 'next/navigation';
import { BackLink } from '@/components/BackLink';
import { ListGroup, ListRow } from '@/components/ListRow';
import { PortfolioSummary } from '@/components/PortfolioSummary';
import { getPortfolio } from '@/lib/portfolio/service';
import { parseRange } from '@/lib/networth/hero';
import { format } from '@/lib/money';
import { formatPercent } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * One investment account (spec §7): its value, what the market did to it, and
 * what it holds. The return is the portfolio's own calculation scoped to this
 * account, not a second implementation of it.
 */
export default async function PortfolioAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  const [{ id }, { range: rangeParam }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const view = await getPortfolio(parseRange(rangeParam), { accountId: id });
  const account = view?.accounts[0];
  if (!view || !account) notFound();

  const total = view.totalValue.minor;
  const holdings = [...view.holdings].sort((a, b) => Number((b.value?.minor ?? 0n) - (a.value?.minor ?? 0n)));

  return (
    <>
      <BackLink href="/portfolio">Portfolio</BackLink>

      <PortfolioSummary
        view={view}
        label={`${account.name} · ${account.institutionName}`}
        basePath={`/portfolio/${id}`}
      />

      <div className="mt-8">
        <ListGroup title="Holdings">
          {holdings.map((holding) => (
            <ListRow
              key={holding.id}
              title={holding.ticker ?? holding.name ?? 'Unknown security'}
              detail={
                <>
                  {holding.ticker && holding.name ? `${holding.name} · ` : ''}
                  <span data-money>{trimQuantity(holding.quantity)} shares</span>
                </>
              }
              value={holding.value ? format(holding.value, { compactCents: true }) : '—'}
              valueDetail={
                holding.value && total !== 0n
                  ? formatPercent(Number((holding.value.minor * 10_000n) / total) / 10_000)
                  : undefined
              }
            />
          ))}
        </ListGroup>
      </div>
    </>
  );
}

function trimQuantity(quantity: string): string {
  return quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity;
}
