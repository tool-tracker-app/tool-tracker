import type { Model } from './client';
import { photoSrc } from './tool-status';
import { ReceiptProofFields, useReceiptProof } from './receipt-proof';
import { useCompany } from './session';
import { TransferReturnDate, useTransferDate } from './transfer-return-date';
import { Button, OverlayDialog, TextAreaField } from './kit';
import { useQueueDecision, useQueuePermissions } from './operations-state';
import type { QueueEntry } from './queue-groups';

const handoffOutcomes: Record<Model<'HandoffView'>['status'], string> = {
  pending: '',
  accepted: 'Accepted',
  declined: 'Declined',
  cancelled: 'Cancelled',
};

/**
 * A return, pickup or transfer with its note. Accept and decline belong to the receiver; the
 * sender may cancel; a manager answering for the tool may stop it with a reason. A pickup's
 * requester may also withdraw the request it fulfils.
 */
export function HandoffReviewDialog({
  handoff,
  asset,
  entry,
  pickupRequest,
  toolName,
  onClose,
}: {
  handoff: Model<'HandoffView'>;
  asset: Model<'AssetView'> | undefined;
  entry: QueueEntry | undefined;
  pickupRequest: Model<'RequestView'> | undefined;
  toolName: string;
  onClose(): void;
}) {
  const c = useCompany();
  const decision = useQueueDecision();
  const proof = useReceiptProof(c.company_id);
  const permissions = useQueuePermissions();
  const { receiving, cancelling, voidAllowed } = permissions.handoff(handoff, asset);
  const withdraw = !!pickupRequest && permissions.request(pickupRequest).withdraw;
  const isReturn = !!handoff.destination_warehouse_id;
  const date = useTransferDate(receiving && !isReturn, asset?.due_on);
  const noun = handoff.tool_request_id ? 'pickup' : isReturn ? 'return' : 'transfer';
  const decide = (action: 'accept' | 'decline' | 'cancel' | 'void') => {
    if (action === 'void' && !decision.note.trim()) {
      decision.setError(`Add a note saying why you're stopping this ${noun}.`);
      return;
    }
    const receipt = async () => ({
      ...(handoff.requires_unit_code ? await proof.body() : {}),
      expected_return_on: date.required ? date.selected : undefined,
    });
    void decision.decideHandoff(handoff, action, onClose, action === 'accept' ? receipt : undefined);
  };
  const status = entry?.status || handoffOutcomes[handoff.status];
  const receipt =
    handoff.receipt_verification === 'photo'
      ? 'Accepted by photo. Check that it shows this tool’s code.'
      : handoff.receipt_verification === 'code'
        ? 'Accepted with the code on the tool.'
        : '';
  const receiptPhoto = photoSrc(c.company_id, handoff.receipt_photo_id, 'display');
  return (
    <OverlayDialog
      label={`Review ${toolName}`}
      onClose={onClose}
      panelClassName="admin-dialog operations-dialog"
      showCloseButton
    >
      <div className="dialog-heading queue-dialog-heading">
        <h2>{toolName}</h2>
        <p>{entry?.title ?? `${handoff.proposed_by_name} sent the ${toolName} to ${handoff.destination_name}`}</p>
        {status && <p className="queue-dialog-status">{status}</p>}
        {handoff.note && <p className="queue-row__note">“{handoff.note}”</p>}
        {handoff.resolution_note && <p className="queue-row__note">“{handoff.resolution_note}”</p>}
        {receipt && <p className="queue-dialog-status">{receipt}</p>}
        {receiptPhoto && (
          <a className="receipt-photo" href={receiptPhoto} target="_blank" rel="noreferrer">
            <img src={receiptPhoto} alt={`Photo taken when the ${toolName} was accepted`} loading="lazy" />
          </a>
        )}
      </div>
      {(receiving || cancelling || voidAllowed || withdraw) && (
        <TextAreaField
          rows={1}
          label="Note"
          hint={voidAllowed && !receiving && !cancelling ? 'Required to stop it' : undefined}
          value={decision.note}
          onChange={decision.setNote}
          placeholder="Optional"
          maxLength={2000}
        />
      )}
      {receiving && handoff.requires_unit_code && <ReceiptProofFields proof={proof} disabled={decision.busy} />}
      <TransferReturnDate date={date} />
      {decision.error && (
        <p className="form-error" role="alert">
          {decision.error}
        </p>
      )}
      <div className="dialog-actions">
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        {withdraw && pickupRequest && (
          <Button
            variant="ghost"
            disabled={decision.busy}
            onClick={() => void decision.decideRequest(pickupRequest, 'withdraw', onClose)}
          >
            Withdraw request
          </Button>
        )}
        {cancelling && (
          <Button variant="ghost" disabled={decision.busy} onClick={() => decide('cancel')}>
            Cancel {noun}
          </Button>
        )}
        {voidAllowed && !cancelling && !receiving && (
          <Button variant="danger" disabled={decision.busy} onClick={() => decide('void')}>
            Stop {noun}
          </Button>
        )}
        {receiving && (
          <>
            <Button variant="secondary" disabled={decision.busy} onClick={() => decide('decline')}>
              Decline
            </Button>
            <Button
              disabled={decision.busy || !date.ready || (handoff.requires_unit_code && !proof.ready)}
              onClick={() => decide('accept')}
            >
              {decision.busy ? 'Saving…' : isReturn ? 'Accept return' : 'Accept'}
            </Button>
          </>
        )}
      </div>
    </OverlayDialog>
  );
}
