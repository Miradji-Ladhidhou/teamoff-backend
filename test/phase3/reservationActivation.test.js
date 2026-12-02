'use strict';

const { loadSource } = require('./loadSource');
const dayjs = require('dayjs');
const isSameOrBefore = require('dayjs/plugin/isSameOrBefore');
const { Op } = require('sequelize');

dayjs.extend(isSameOrBefore);

function createService(joursAcquis) {
  const reservation = {
    id: 'leave-1',
    entreprise_id: 'company-1',
    utilisateur_id: 'employee-1',
    conge_type_id: 'type-1',
    date_debut: '2027-07-01',
    date_fin: '2027-07-05',
    jours_calcules: 5,
    statut: 'reserve',
    save: jest.fn(async () => reservation),
  };
  const entreprise = {
    id: 'company-1',
    politique_conges: {
      approval_workflow: 'manager_admin',
      overlap_behavior: 'warning',
    },
  };
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    afterCommit: jest.fn(),
  };
  const auditConge = {
    activated: jest.fn().mockResolvedValue(undefined),
    skipped: jest.fn().mockResolvedValue(undefined),
  };
  const models = {
    Conge: {
      findAll: jest.fn().mockResolvedValue([reservation]),
      findOne: jest.fn().mockResolvedValue(null),
    },
    CongeImputation: {},
    CompteurConges: {
      findAll: jest.fn().mockResolvedValue([{
        annee: 2027,
        jours_acquis: joursAcquis,
        jours_reserves: 5,
      }]),
    },
    CongeType: {
      findByPk: jest.fn().mockResolvedValue({ libelle: 'Congés payés' }),
    },
    Utilisateur: {
      findByPk: jest.fn().mockResolvedValue({
        id: 'employee-1',
        prenom: 'Employé',
        nom: 'Test',
        email: 'employee@test.internal',
        service: 'Support',
      }),
    },
    Entreprise: {
      findByPk: jest.fn().mockResolvedValue(entreprise),
    },
    sequelize: {
      transaction: jest.fn(callback => callback(transaction)),
    },
  };
  const resolved = jest.fn().mockResolvedValue(undefined);
  const service = loadSource('src/services/congesService.js', {
    '../models': models,
    './notificationService': {
      sendEmail: resolved,
      creerNotification: resolved,
    },
    './emailService': {},
    './auditHelper': { auditConge, auditEntity: {}, logAudit: resolved },
    './auditActions': {},
    './mouvementSoldeService': { logMouvement: resolved, descriptionConge: () => '' },
    './quotasService': { ensureCounter: resolved },
    './leaveNotificationRecipients': { getLeaveNotificationRecipients: resolved.mockResolvedValue([]) },
    './managerEventNotificationService': {
      notifyConfiguredManagerEvent: resolved,
      notifyAdminsInformationEvent: resolved,
    },
    './businessNotificationContext': {
      wrapWorkflow: fn => fn,
      setNotificationEvent: jest.fn(),
      prepareRecipientSafely: resolved,
    },
    './leavePolicyService': {},
    './joursFeriesService': {},
    './politiqueConges': {
      getLeaveRules: company => company.politique_conges,
      getEffectiveLeaveRules: rules => rules,
      getManagerServicePermissions: jest.fn(),
      getManagerUserWhere: jest.fn(),
      canManagerAccessService: jest.fn(),
      getRequiredNotice: jest.fn(),
    },
    sequelize: { Op },
    dayjs,
    'dayjs/plugin/isSameOrBefore': isSameOrBefore,
    '../utils/validation': {
      validateUUID: jest.fn(),
      validateDateRange: jest.fn(),
      validateDemiJournee: jest.fn(),
    },
    '../utils/dateFormatter': { formatDateFR: value => String(value) },
    '../utils/logger': { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  }).exports;

  return { service, reservation };
}

test('manager workflow leaves a reservation pending while its balance is insufficient', async () => {
  const { service, reservation } = createService(4);

  const result = await service.tryActivateReservations('employee-1', 'type-1', 2027);

  expect(result.activated).toHaveLength(0);
  expect(result.still_pending).toEqual([
    expect.objectContaining({ conge_id: reservation.id, solde_manquant: 1 }),
  ]);
  expect(reservation.statut).toBe('reserve');
  expect(reservation.save).not.toHaveBeenCalled();
});

test('manager workflow activates a reservation once its balance is sufficient', async () => {
  const { service, reservation } = createService(5);

  const result = await service.tryActivateReservations('employee-1', 'type-1', 2027);

  expect(result.activated).toEqual([
    expect.objectContaining({ conge_id: reservation.id, new_statut: 'en_attente_manager' }),
  ]);
  expect(reservation.statut).toBe('en_attente_manager');
  expect(reservation.save).toHaveBeenCalledTimes(1);
});
