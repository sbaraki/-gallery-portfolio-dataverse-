/** The one shell for entering or changing a record: a side panel on the right, the page still in view behind it.
 *
 *  Panel or dialog? (DESIGN.md, "Panels and dialogs")
 *  - Panel (this): create or edit a record — New project, Project details, phases, gates, RAID items, requests,
 *    expenses, sites, galleries, key dates. Room for paired fields; the context it came from stays visible.
 *  - Dialog: a decision that commits something (approve, send to the EO, record an approval, a gate decision), a
 *    confirmation, or a one-field change (source of funds, a template's name). Centred, it asks for one answer. */
import { Button, DrawerBody, DrawerFooter, DrawerHeader, DrawerHeaderTitle, OverlayDrawer } from "@fluentui/react-components";
import { Dismiss20Regular } from "@fluentui/react-icons";
import type { FormEvent, ReactNode, Ref } from "react";

export function FormDrawer({ title, kicker, onCancel, onSubmit, actions, noValidate, formRef, children }: {
  title: ReactNode;
  /** One quiet line above the title: what the record belongs to. */
  kicker?: ReactNode;
  onCancel(): void;
  onSubmit(e: FormEvent<HTMLFormElement>): void;
  /** The primary button (type="submit"); Cancel follows it. */
  actions: ReactNode;
  noValidate?: boolean;
  formRef?: Ref<HTMLFormElement>;
  children: ReactNode;
}) {
  return (
    <OverlayDrawer open position="end" size="medium" className="gp-drawer gp-form-drawer"
      onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <form className="gp-drawer-form" noValidate={noValidate} ref={formRef} onSubmit={onSubmit}>
        <DrawerHeader>
          <DrawerHeaderTitle action={<Button appearance="subtle" aria-label="Close" icon={<Dismiss20Regular />} onClick={onCancel} />}>
            {kicker && <span className="gp-kicker">{kicker}</span>}
            <span className="gp-drawer-title">{title}</span>
          </DrawerHeaderTitle>
        </DrawerHeader>
        <DrawerBody className="gp-dialog-body gp-drawer-fields">{children}</DrawerBody>
        <DrawerFooter className="gp-drawer-foot">
          {actions}
          <Button onClick={onCancel}>Cancel</Button>
        </DrawerFooter>
      </form>
    </OverlayDrawer>
  );
}
