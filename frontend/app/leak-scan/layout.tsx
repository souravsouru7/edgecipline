import { constructNoIndexMeta } from "../../config/seo";

export const metadata = constructNoIndexMeta("Leak Scan");

export default function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
