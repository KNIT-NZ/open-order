# P730 Guard Rules v1.3-FA4 (Following Architecture Design v4, C5)

**Label: tuned on H13, in-sample.**

Derived from `P730-GUARD-RULES-v1.2.md` (sha256 93263b0f45fd8f9856638a2f34af5a1262c10646e9cbb6a330d519fa05da30e3) under Following Architecture Design v4 (sha256 9345ec567c72d3bb032c460379de6dd48388f1bc992efa087a6e8694866eaf6c), section 3.2 and C5.

- Support pools S and S1 (V1 to V3) and unknown-verdict handling are unchanged from v1.2 (W5).
- R2, R3 and R4 are unchanged from v1.2.
- R1 change (C5): within S1, a negated source sentence may match on the claim clause's distinctive stems (`len(cl_dstems & _dstems(x)) >= C5_MIN_DSTEMS`), with qualification parity (`QUALIFIER`: a qualified source sentence never supports an unqualified claim). If matched, record in `c5_suppressed` and `supported` without acting.
- Constraint (line 30): no A11 or G1 set-aside cue list is imported or referenced; C5 does not call or copy G1's support check.

```p730-patterns
NEGMODAL ::: \b(?:cannot|can ?not|can't|could not|couldn't|may not|must not|might not|is not permitted|are not permitted|not be permitted|is not allowed|are not allowed|not be allowed|is prohibited|are prohibited|is barred|are barred|unable to|not able to|would not be able to)\b
HEADSKIP ::: be|been|have|has|the|a|an|then|further|simply|lawfully|properly|validly|legitimately|formally|now|still|yet|so|to|in|that|this|it|they|he|she|its|their
NEGOP ::: \b(?:not|cannot|no|never|nor|without)\b|n't\b
RESTRICT ::: \brestrict(?:s|ed|ing|ion|ions)?\b|\blimit(?:s|ed)? (?:to|the)\b|\bexclusively\b|\b(?:may|can|must) (?:\w+ ){0,3}only (?:in|use|speak|address)\b|\bonly (?:in )?english\b|\bnot (?:among|one of) (?:the|these|those) (?:\w+ )?(?:permitted|authori[sz]ed|allowed|listed)\b|\bnot an? (?:authori[sz]ed|permitted|allowed|recogni[sz]ed) language\b
EXCLMARK ::: \b(?:only|not|no|except|unless|exclusively|limited|restrict\w*|must|cannot|other than)\b
ONLYIF ::: \bonly (?:if|when|with|after|where|once|on condition|upon)\b|\bprovided (?:that )?\b|\bon condition that\b|\bconditional (?:on|upon)\b
NECMARK ::: \b(?:must|shall|only|unless|required|requires|need to|needs to|has to|have to)\b
NECNEG ::: \b(?:cannot|not|never) be required\b|\bnot required\b|\bnot need\b
AUTHPERM ::: \b(?:if|when|with|unless|subject to|at the discretion of)\s+(?:the\s+)?(?:speaker|presiding officer|chair|chairperson|deputy speaker|assistant speaker)(?:'s)?\s+(?:\w+\s+){0,2}?(permits?|permission|allows?|agrees?|approv\w*|grants?|discretion|consents?|directs?)\b|\b(?:speaker|presiding officer|chair|chairperson)\s+(?:may|can|could)\s+(?:\w+\s+)?(permit|allow|grant|approve|agree)\b|\b(?:presiding officer|speaker|chair|chairperson)'s\s+(permission|approval|discretion|agreement|consent)\b
GRANTMAP ::: permi=permi,allow|allow=allow,permi|agree=agree|appro=approv|grant=grant|discr=discretion|conse=consent|direc=direct
CLAUSE_SPLIT ::: ,?\s+(?:though|although|but|while|whereas|however|noting)\b|;\s+
GENERIC ::: member|members|speaker|house|chair|chairperson|their|there|which|would|could|should|other|these|those|where|being|given|under|about|after|before|question|debate|speech|continue|address|directly|remarks|whether|answer
QUALIFIER ::: \b(?:unless|except|only if|subject to|discretion)\b
C5_MIN_DSTEMS ::: 3
```
