import { OverlaySession } from "@/ui/overlay-session";
import { useQuery } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import { useState } from "react";
import { InsetGroup, Row } from "@/components/inset-group";
import { appsSuffix, getPersonalPrefix } from "../personal-prefix/client";
import { PrefixEditor } from "./prefix-editor";

export function PersonalPrefixRow({ userId }: { userId?: string }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["personal-prefix", userId ?? "me"],
    queryFn: ({ signal }) => getPersonalPrefix(userId, signal),
    retry: false,
  });
  const prefix = query.data;
  if (!prefix) return null;
  const suffix = appsSuffix(prefix.suffixes);
  const row = (
    <Row
      icon={Globe}
      label="個人網址"
      detail={`*.${prefix.prefix}.${suffix}`}
      href="#prefix"
      onNavigate={() => setOpen(true)}
    />
  );
  return (
    <>
      {userId ? <InsetGroup caption="應用網址">{row}</InsetGroup> : row}
      <OverlaySession value={open ? true : null}>
        {(_, control) => (
          <PrefixEditor
            {...control}
            prefix={prefix.prefix}
            suffix={suffix}
            {...(userId ? { userId } : {})}
            onClose={() => setOpen(false)}
            onChanged={async () => {
              await query.refetch();
            }}
          />
        )}
      </OverlaySession>
    </>
  );
}
