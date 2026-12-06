import { constructNoIndexMeta } from "../../config/seo";

export const metadata = constructNoIndexMeta("Mentor Share");

export default function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
