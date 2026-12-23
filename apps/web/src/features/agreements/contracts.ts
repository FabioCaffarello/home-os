export type AgreementActionState = {
  status?: "success" | "conflict" | "error";
  message?: string;
};

export type AgreementMutationAction = (
  previous: AgreementActionState,
  formData: FormData,
) => Promise<AgreementActionState>;

export type AgreementCandidate = {
  membershipId: string;
  displayName: string;
  isCurrentUser: boolean;
};

export type AgreementCurrentParticipant = AgreementCandidate & {
  weightBasisPoints: number | null;
};
