declare interface ILernportalWebPartStrings {
  // Eigenschaftenbereich
  PropertyPaneDescription: string;
  ConnectionGroupName: string;
  DisplayGroupName: string;
  ApiBaseUrlLabel: string;
  ApiBaseUrlDescription: string;
  ApiAppIdUriLabel: string;
  ApiAppIdUriDescription: string;
  CourseSiteUrlLabel: string;
  CourseSiteUrlDescription: string;
  StartViewLabel: string;
  TitleLabel: string;

  // Navigation
  NavStart: string;
  NavCatalog: string;
  NavMyCourses: string;
  NavMandatory: string;
  NavCertificates: string;
  NavTeam: string;
  NavAdmin: string;

  // Allgemein
  Loading: string;
  ErrorTitle: string;
  NotConfigured: string;
  Retry: string;
  Back: string;
  Minutes: string;
  Lessons: string;
  Modules: string;
  Percent: string;
  OpenInNewTab: string;

  // Start
  GreetingMorning: string;
  GreetingDay: string;
  GreetingEvening: string;
  MandatoryOpenSummary: string;
  NoMandatoryOpen: string;
  StatMandatoryOpen: string;
  StatInProgress: string;
  StatCertificates: string;
  ContinueLearning: string;
  Continue: string;
  NothingInProgress: string;
  ShowAll: string;

  // Status
  StatusNotStarted: string;
  StatusInProgress: string;
  StatusCompleted: string;
  StatusOverdue: string;
  DueOn: string;
  Locked: string;
  MandatoryBadge: string;

  // Katalog
  CatalogTitle: string;
  FilterAll: string;
  SearchPlaceholder: string;
  NoCoursesFound: string;

  // Kurs
  WhatYouLearn: string;
  CourseContent: string;
  CourseInfo: string;
  Responsible: string;
  Version: string;
  PassMark: string;
  ValidMonths: string;
  YourProgress: string;
  StartCourse: string;
  CertificateInfo: string;

  // Player
  CompleteLesson: string;
  LessonCompleted: string;
  NextLesson: string;
  CourseCompletedTitle: string;
  CourseCompletedText: string;
  ToCertificates: string;
  BackToCourse: string;
  LessonTypeVideo: string;
  LessonTypeText: string;
  LessonTypePage: string;
  LessonTypeFile: string;
  LessonTypeLp: string;
  LessonTypeScorm: string;
  LessonTypeQuiz: string;
  LpSource: string;
  LpStepDone: string;
  ScormStart: string;
  ScormRefresh: string;
  ScormHint: string;
  ScormScore: string;
  ScormTime: string;
  QuizCheck: string;
  QuizMultipleHint: string;
  QuizRight: string;
  QuizWrong: string;
  QuizPartly: string;
  QuizPassed: string;
  QuizFailed: string;
  QuizAttemptsLeft: string;
  QuizNoAttemptsLeft: string;
  QuizAlreadyPassed: string;
  QuizNewAttempt: string;
  CourseVersionLabel: string;

  // Team
  TeamTitle: string;
  TeamIntro: string;
  TeamMembers: string;
  TeamCompliant: string;
  TeamOverdue: string;
  TeamDueSoon: string;
  TeamOnlyOpen: string;
  TeamSearch: string;
  TeamExport: string;
  TeamNoMembers: string;
  TeamNoAssignments: string;
  TeamAllDone: string;
  TeamOutdatedVersion: string;
  TeamColPerson: string;
  TeamColCourse: string;
  TeamColStatus: string;
  TeamColDue: string;
  TeamColCompleted: string;
  TeamUpdated: string;

  // Zertifikate
  CertificatesTitle: string;
  NoCertificates: string;
  ValidUntil: string;
  DownloadPdf: string;

  // Verwaltung
  AdminTitle: string;
  AdminIntro: string;
  AdminProvider: string;
  AdminProviderOpenScorm: string;
  AdminProviderOpenScormDesc: string;
  AdminProviderScormCloud: string;
  AdminProviderScormCloudDesc: string;
  AdminUpload: string;
  AdminInspect: string;
  AdminDetected: string;
  AdminStandard: string;
  AdminLaunchFile: string;
  AdminTargetCourse: string;
  AdminTargetModule: string;
  AdminImport: string;
  AdminImported: string;
  AdminCertTitle: string;
  AdminCertIntro: string;
  AdminCertPreview: string;
  AdminNoAccess: string;
}

declare module 'LernportalWebPartStrings' {
  const strings: ILernportalWebPartStrings;
  export = strings;
}
