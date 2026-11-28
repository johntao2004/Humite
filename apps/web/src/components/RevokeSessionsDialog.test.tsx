// 验证明确确认才撤销会话，取消路径必须没有撤销请求。
// Checks session revocation requires confirmation and cancellation sends no revocation request.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect,it,vi } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { api } from "../api/client";
import { RevokeSessionsDialog } from "./RevokeSessionsDialog";
it("requires an explicit confirmation and sends nothing when cancelled",async()=>{
 const revoke=vi.spyOn(api,"revokeUserSessions").mockResolvedValue();const close=vi.fn();const done=vi.fn();
 render(<TestProviders><RevokeSessionsDialog target={{id:"member-id",displayName:"成员"}} onClose={close} onRevoked={done}/></TestProviders>);
 expect(revoke).not.toHaveBeenCalled();fireEvent.click(screen.getByRole("button",{name:"取消"}));expect(revoke).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"退出所有设备"}));await waitFor(()=>expect(revoke).toHaveBeenCalledWith("member-id"));expect(done).toHaveBeenCalledOnce();revoke.mockRestore();
});

it("localizes confirmation dialog and fallback error in English",async()=>{
 const revoke=vi.spyOn(api,"revokeUserSessions").mockRejectedValueOnce("non-error");
 const close=vi.fn();const done=vi.fn();
 render(<TestProviders locale="en"><RevokeSessionsDialog target={{id:"member-id",displayName:"Alex"}} onClose={close} onRevoked={done}/></TestProviders>);
 expect(screen.getByRole("dialog",{name:"Sign Out All Devices"})).toBeInTheDocument();
 expect(screen.getByText(/Sign "Alex" out of all devices\?/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
 expect(revoke).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Sign Out All Devices"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("Failed to sign out devices. Please try again.");
 expect(done).not.toHaveBeenCalled();
 revoke.mockRestore();
});
