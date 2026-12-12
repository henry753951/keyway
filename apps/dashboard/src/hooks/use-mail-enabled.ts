import { useQuery } from "@tanstack/react-query";
import { getEmailSignIn } from "@/api/client";

/** Whether the server sends mail (Resend or SMTP): email codes and mailed invite links. */
export function useMailEnabled(): boolean {
  const query = useQuery({
    queryKey: ["auth", "email"],
    queryFn: ({ signal }) => getEmailSignIn(signal),
    staleTime: 5 * 60_000,
  });
  return query.data === true;
}
