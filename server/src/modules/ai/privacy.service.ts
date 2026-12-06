import { AIConversation, AIMessage, CareerRoadmap, InterviewQuestion, InterviewSession, JobDescription, JobMatch, Resume, ResumeAnalysis, SkillProfile } from '../../models';
import type { AuthContext } from '../../types/auth';
import { owned } from './access';
import { resumeStorage } from './files/storage';

/**
 * "Delete my AI data": removes everything the student created in the AI platform, INCLUDING the stored resume files
 * (overwritten before deletion). Usage logs and the daily counters are kept: they contain no content, and the counters
 * are what stop a student from bypassing the daily limit by deleting their data.
 */
export async function deleteAllMyAiData(auth: Pick<AuthContext, 'userId' | 'collegeId'>) {
  const f = owned(auth);
  const resumes = await Resume.find(f).select('storageKey');
  for (const r of resumes) await resumeStorage.remove(r.storageKey);
  const results = await Promise.all([
    Resume.deleteMany(f), ResumeAnalysis.deleteMany(f), JobDescription.deleteMany(f), JobMatch.deleteMany(f), AIMessage.deleteMany(f), AIConversation.deleteMany(f),
    SkillProfile.deleteMany(f), CareerRoadmap.deleteMany(f), InterviewQuestion.deleteMany(f), InterviewSession.deleteMany(f),
  ]);
  const [res, an, jd, jm, msg, conv, sp, rm, iq, is] = results.map((r) => r.deletedCount);
  return { resumes: res, analyses: an, jobDescriptions: jd, jobMatches: jm, messages: msg, conversations: conv, skillProfiles: sp, roadmaps: rm, interviewQuestions: iq, interviews: is };
}
