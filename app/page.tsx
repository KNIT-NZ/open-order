import { connection } from "next/server";
import OpenOrderPage from "../components/open-order/OpenOrderPage";
import { cardLayoutEnabled } from "../lib/open-order/card-layout";

// The selector is read on the server and passed into the client page, so the
// browser render uses the same decision. It is active only when the value is exactly "1".
export default async function Page() {
  await connection();
  return <OpenOrderPage cardLayout={cardLayoutEnabled()} />;
}
