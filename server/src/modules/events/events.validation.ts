import { z } from 'zod';
import { EVENT_ACTIONS, EVENT_CATEGORIES, EVENT_MODES, EVENT_STATUSES } from '@campusx/shared';
import { objectId, optionalUrl, pageQuery, searchField } from '../../utils/validation';

const date = z.coerce.date();
const venue = z.object({ name: z.string().trim().max(150).optional(), address: z.string().trim().max(300).optional() }).strict();
const teamSize = z.object({ min: z.number().int().min(1).max(20), max: z.number().int().min(1).max(20) }).strict();
const tags = z.array(z.string().trim().toLowerCase().min(1).max(30)).max(10);

// NOTE: no collegeId / status / counters / approval fields exist here: they can never be client-supplied.
export const createEventSchema = z
  .object({
    title: z.string().trim().min(3).max(150),
    description: z.string().trim().max(10_000).optional(),
    category: z.enum(EVENT_CATEGORIES),
    mode: z.enum(EVENT_MODES),
    visibility: z.enum(['public', 'private']).optional(),
    startAt: date,
    endAt: date,
    registrationOpensAt: date,
    registrationClosesAt: date,
    venue: venue.optional(),
    meetingUrl: optionalUrl().optional(),
    bannerUrl: optionalUrl().optional(),
    capacity: z.number().int().min(1).max(100_000).optional(),
    participationType: z.enum(['individual', 'team']).optional(),
    teamSize: teamSize.optional(),
    allowExternalColleges: z.boolean().optional(),
    eligibleCollegeIds: z.array(objectId).max(50).optional(),
    departmentId: objectId.optional(),
    tags: tags.optional(),
    organizerIds: z.array(objectId).max(20).optional(),
  })
  .strict();

export const updateEventSchema = z
  .object({
    title: z.string().trim().min(3).max(150),
    description: z.string().trim().max(10_000).nullable(),
    category: z.enum(EVENT_CATEGORIES),
    mode: z.enum(EVENT_MODES),
    visibility: z.enum(['public', 'private']),
    startAt: date,
    endAt: date,
    registrationOpensAt: date,
    registrationClosesAt: date,
    venue,
    meetingUrl: optionalUrl().nullable(),
    bannerUrl: optionalUrl().nullable(),
    capacity: z.number().int().min(1).max(100_000).nullable(),
    participationType: z.enum(['individual', 'team']),
    teamSize,
    allowExternalColleges: z.boolean(),
    eligibleCollegeIds: z.array(objectId).max(50),
    departmentId: objectId.nullable(),
    tags,
    organizerIds: z.array(objectId).max(20),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

export const idParam = z.object({ id: objectId });
export const regParams = z.object({ id: objectId, regId: objectId });

export const transitionSchema = z.object({ action: z.enum(EVENT_ACTIONS), note: z.string().trim().max(500).optional() }).strict();

export const manageQuery = z.object({
  ...pageQuery,
  status: z.enum(EVENT_STATUSES).optional(),
  category: z.enum(EVENT_CATEGORIES).optional(),
  search: searchField,
});

const csvCategories = z
  .string()
  .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
  .pipe(z.array(z.enum(EVENT_CATEGORIES)).max(EVENT_CATEGORIES.length));

export const catalogQuery = z.object({
  ...pageQuery,
  q: searchField,
  category: csvCategories.optional(),
  mode: z.enum(EVENT_MODES).optional(),
  participation: z.enum(['individual', 'team']).optional(),
  collegeId: objectId.optional(),
  when: z.enum(['current', 'upcoming', 'ongoing', 'past', 'all']).default('current'),
  registrationOpen: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  sort: z.enum(['soonest', 'latest', 'closing', 'newest']).default('soonest'),
  from: date.optional(),
  to: date.optional(),
});

export const registrationsQuery = z.object({
  ...pageQuery,
  status: z.enum(['confirmed', 'waitlisted', 'cancelled', 'rejected']).optional(),
  search: searchField,
});

export const removeRegistrationSchema = z.object({ reason: z.string().trim().max(300).optional() }).strict();
