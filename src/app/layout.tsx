import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Dellivery NDR Rescue",
  description: "NDR rescue agent and operations console",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
