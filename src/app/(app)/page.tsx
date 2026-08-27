import { Placeholder, ScreenHeading } from '@/components/Placeholder';

export default function HomePage() {
  return (
    <>
      <ScreenHeading>Home</ScreenHeading>
      <Placeholder
        title="No accounts connected"
        body="Net worth appears once an institution is linked. Slope will not show a
              number it cannot derive from real account data."
      />
    </>
  );
}
