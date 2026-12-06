export interface PageInput {
  page: number;
  limit: number;
}

export const toSkip = ({ page, limit }: PageInput) => (page - 1) * limit;
