import { Placeholder, ScreenHeading } from '@/components/Placeholder';

export default function PortfolioPage() {
  return (
    <>
      <ScreenHeading>Portfolio</ScreenHeading>
      <Placeholder
        title="No investment accounts"
        body="Returns are calculated from holdings and contribution history. Until an
              investment account is linked there is nothing to compute."
      />
    </>
  );
}
