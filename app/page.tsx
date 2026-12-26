import { connection } from "next/server";
import OpenOrderPage from "../components/open-order/OpenOrderPage";
import { cardLayoutEnabled } from "../lib/open-order/card-layout";
import { withheldCardEnabled } from "../lib/open-order/withheld-card";

// Selectors are read on the server and passed into the client page, so the
// browser render uses the same decision. Each is active only when its value is exactly "1".
// Any other value leaves that decision off. When both are off, the page stays on its static path.
export default async function Page() {
  const cardLayout = cardLayoutEnabled();
  const withheldCard = withheldCardEnabled();
  if (cardLayout || withheldCard) await connection();
  return <OpenOrderPage cardLayout={cardLayout} withheldCard={withheldCard} />;
}
