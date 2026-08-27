import { Placeholder, ScreenHeading } from '@/components/Placeholder';

export default function CashFlowPage() {
  return (
    <>
      <ScreenHeading>Cash Flow</ScreenHeading>
      <Placeholder
        title="No transactions yet"
        body="Income, spending and the month-end projection need at least one linked
              account with transaction history."
      />
    </>
  );
}
