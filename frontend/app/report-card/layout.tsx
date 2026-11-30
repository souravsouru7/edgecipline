import { constructNoIndexMeta } from "../../config/seo";

export const metadata = constructNoIndexMeta("Report Card");

export default function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
