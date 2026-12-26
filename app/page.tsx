import { connection } from "next/server";
import OpenOrderPage from "../components/open-order/OpenOrderPage";
import { cardLayoutEnabled } from "../lib/open-order/card-layout";

// The selector is read on the server and passed into the client page, so the
// browser render uses the same decision. It is active only when the value is exactly "1".
// Any other value leaves the page on the static path it had before this selector.
export default async function Page() {
  const cardLayout = cardLayoutEnabled();
  if (cardLayout) await connection();
  return <OpenOrderPage cardLayout={cardLayout} />;
}
