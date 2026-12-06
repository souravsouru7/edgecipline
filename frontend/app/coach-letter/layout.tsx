import { constructNoIndexMeta } from "../../config/seo";

export const metadata = constructNoIndexMeta("Coach Letter");

export default function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
