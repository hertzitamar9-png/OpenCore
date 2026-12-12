"""Append individually reviewed Hub models to the offline bundled package catalog."""
import copy
import fnmatch
import hashlib
import json
import re
from pathlib import PurePosixPath

from hf_catalog import build_plan, _pin, stable_id, echo_context_tokens, generation_defaults, safe_filename
from hf_download import validate_entry
from hf_lineage import same_checkpoint, bases, quantized_relation, checkpoint_name
from managed_engines import INKLING_ENGINES, INKLING_GGUF


def append_requested(entries, manifest, snapshots):
    research = json.loads(manifest.read_text(encoding='utf-8'))
    existing = {entry['id'] for entry in entries}

    def read(repository):
        value = json.loads((snapshots / (repository.replace('/', '--') + '.api.json')).read_text(encoding='utf-8'))
        if value['id'].lower() != repository.lower():
            raise ValueError('Requested-model snapshot identity differs: ' + repository)
        return value

    for row in research['models']:
        original = read(row['repository'])
        family = row['familyId']
        prior = [entry for entry in entries if entry.get('familyId') == family]
        if prior and not row.get('reuseFamily'):
            raise ValueError('Requested family already exists without an explicit reuse contract')
        known = {(entry['format'], entry['quantization'].upper().replace('FP16', 'F16').replace('FP32', 'F32')) for entry in prior}
        for source in row['sources']:
            repository = source['repository']
            metadata = read(repository)
            if repository.lower() != row['repository'].lower() and not same_checkpoint(metadata, {row['repository'].lower()}):
                evidence = source.get('publisherEvidence')
                readme = snapshots / (row['repository'].replace('/', '--') + '.README.md')
                alias = source.get('derivationRoot')
                alias_ok = (alias and alias == source.get('publisherLinkedRoot') and source.get('publisherEvidence') == original['sha']
                            and readme.is_file() and 'https://huggingface.co/' + alias in readme.read_text(encoding='utf-8')
                            and (same_checkpoint(metadata, {alias.lower()}) or
                                 quantized_relation(metadata) and bases(metadata) == {alias.lower()}
                                 and checkpoint_name(repository) == checkpoint_name(alias.removesuffix('-BF16'))))
                # Some publishers list their precision editions as literal
                # repository names in a table rather than full Hub links.
                # Accept only an explicitly reviewed, exact same-owner edition.
                edition=source.get('publisherEdition')
                edition_ok=(evidence==original['sha'] and edition in ('GGUF','FP8','NVFP4')
                            and repository==row['repository']+'-'+edition and readme.is_file()
                            and re.search(r'^\|\s*`'+re.escape(repository.split('/')[1])+r'`\s*\|',readme.read_text(encoding='utf-8'),re.M))
                if not alias_ok and not edition_ok and not (evidence == original['sha'] and repository.split('/')[0] == row['repository'].split('/')[0]
                        and repository.startswith(row['repository'] + '-') and readme.is_file()
                        and 'https://huggingface.co/' + repository in readme.read_text(encoding='utf-8')):
                    raise ValueError('Requested package does not declare the exact checkpoint: ' + repository)
            metadata = copy.deepcopy(metadata)
            config = metadata.get('config') or {}
            text_config = config.get('text_config') or {}
            if not config.get('torch_dtype') and not config.get('dtype'):
                config['dtype'] = text_config.get('dtype', text_config.get('torch_dtype', ''))
            metadata['config'] = config
            plan = build_plan(metadata)
            if source.get('packages'):
                variants = []
                for package in source['packages']:
                    companions = set(package.get('companionFiles', []))
                    pins = []
                    for item in metadata['siblings']:
                        filename = item['rfilename']
                        if not any(fnmatch.fnmatchcase(filename, pattern) for pattern in package['files']):
                            continue
                        role = 'support'
                        if filename in companions:
                            role = 'companion'
                        elif filename.endswith(('.safetensors', '.gguf', '.pt', '.pth', '.onnx', '.cmf', '.litertlm')) or re.search(r'\.onnx_data(?:_\d+)?$', filename):
                            role = 'model'
                        pins.append(_pin(repository, metadata['sha'], item, role))
                    selected = {pin['filename'] for pin in pins}
                    required = companions.union(package.get('requiredFiles', []))
                    if not pins or any(not pin['pinned'] for pin in pins) or not required.issubset(selected):
                        raise ValueError('Incomplete curated package: ' + repository)
                    key = package['key']
                    variant = {'id': stable_id(repository, key), 'variantKey': key, 'repository': repository,
                        'revision': metadata['sha'], 'format': package['format'], 'quantization': package['quantization'],
                        'subdirectory': '', 'category': row['category'], 'files': pins, 'bytes': sum(pin['bytes'] for pin in pins),
                        'installable': package['format'] != 'documentation',
                        'status': 'not-installed', 'sourceUrl': 'https://huggingface.co/' + repository,
                        'gated': bool(metadata.get('gated')), 'runtime': {'adapter': None, 'available': False, 'inferenceVerified': False}}
                    if 'supportedContextTokens' in package:
                        variant['supportedContextTokens'] = package['supportedContextTokens']
                    variants.append(variant)
                plan['variants'] = variants
            if source.get('onlyVariantKeys'):
                plan['variants'] = [entry for entry in plan['variants'] if entry['variantKey'] in source['onlyVariantKeys']]
            # Split GGUF checkpoints often share one projector at the repository
            # root. Attach that pinned companion instead of omitting vision files.
            projectors = [pin for variant in plan['variants'] for pin in variant['files'] if pin['role'] == 'companion']
            if not projectors:
                candidates = [item for item in metadata['siblings'] if 'mmproj' in PurePosixPath(item['rfilename']).name.lower()
                              and item['rfilename'].lower().endswith('.gguf') and '/' not in item['rfilename']]
                candidates.sort(key=lambda item: ('f16' not in item['rfilename'].lower(), item['rfilename']))
                if candidates:
                    projectors = [_pin(repository, metadata['sha'], candidates[0], 'companion')]
            for value in plan['variants']:
                entry = copy.deepcopy(value)
                if source.get('inferenceCategory'):
                    text_override = source['inferenceCategory'] == 'text' and (repository.startswith('LiquidAI/LFM3-') or repository=='mradermacher/Terminal-RSI-27B-i1-GGUF')
                    pointer_override = (source['inferenceCategory'] == 'computer-use'
                                        and repository == 'llstar/deskpaw-cua-2b' and row['category'] == 'computer-use'
                                        and 'Qwen3VLForConditionalGenerationWithPointer' in (original.get('config') or {}).get('architectures', [])
                                        and bool(source.get('runtimeReason')))
                    if not text_override and not pointer_override:
                        raise ValueError('Unreviewed inference category override')
                    entry['category'] = source['inferenceCategory']
                    if pointer_override:
                        entry.update(supportsTextChat=False, inputModalities=['image', 'text'], outputModalities=['coordinates'])
                if source.get('capabilityProfile'):
                    if not (source['capabilityProfile'] == 'haru-full-duplex'
                            and repository == 'higurashi-ai/Haru-4B' and row['category'] == 'omni'
                            and (original.get('config') or {}).get('model_type') == 'haru'
                            and bool(source.get('runtimeReason'))):
                        raise ValueError('Unreviewed capability profile')
                    # Haru emits text alongside continuous audio frames. That
                    # stream is not the text agent's generate/tool-call protocol.
                    entry.update(supportsTextChat=False, inputModalities=['audio', 'text'], outputModalities=['audio', 'text'])
                    entry['haruRuntime'] = 'haru-duplex-v1'
                quant = source.get('quantization', source.get('quantizationLabels', {}).get(entry['quantization'], entry['quantization']))
                identity = (entry['format'], quant.upper().replace('FP16', 'F16').replace('FP32', 'F32'))
                if identity in known:
                    continue
                if entry['id'] in existing:
                    raise ValueError('Requested package already belongs to a bundled card: ' + entry['id'])
                if entry['format'] == 'gguf' and not any(pin['role'] == 'companion' for pin in entry['files']) and projectors:
                    entry['files'].append(copy.deepcopy(projectors[0]))
                if source.get('visionInput'):
                    if (entry['format'] != 'gguf' or original.get('pipeline_tag') != 'image-text-to-text'
                            or not any(pin['role'] == 'companion' for pin in entry['files'])):
                        raise ValueError('Reviewed vision input needs a pinned projector and a vision-language checkpoint')
                    entry['inputModalities'] = ['image', 'text']
                    entry['outputModalities'] = ['text']
                if entry['format'] != 'gguf':
                    selected = {pin['filename'] for pin in entry['files']}
                    for item in metadata['siblings']:
                        path = PurePosixPath(item['rfilename'])
                        if (path.name in ('quantization_config.json', 'video_preprocessor_config.json')
                                and str(path.parent) in ('.', entry['subdirectory']) and str(path) not in selected):
                            entry['files'].append(_pin(repository, metadata['sha'], item, 'support'))
                for filename in source.get('supportFiles', []):
                    item = next((item for item in metadata['siblings'] if item['rfilename'] == filename), None)
                    if item is None:
                        raise ValueError('Required publisher support file is absent: ' + filename)
                    if not any(pin['filename'] == filename for pin in entry['files']):
                        entry['files'].append(_pin(repository, metadata['sha'], item, 'support'))
                if source.get('chatTemplate') is not None:
                    declaration=source['chatTemplate']
                    try:
                        filename=safe_filename(declaration.get('filename'))
                        pins=[pin for pin in entry['files'] if pin['filename']==filename]
                        raw=(snapshots/(repository.replace('/','--')+'.'+filename.replace('/','--'))).read_bytes()
                        digest=hashlib.sha256(raw).hexdigest()
                        blob=hashlib.sha1(b'blob '+str(len(raw)).encode('ascii')+b'\0'+raw).hexdigest()
                        if (len(pins)!=1 or pins[0]['role']!='support' or not pins[0]['pinned']
                                or type(declaration.get('bytes')) is not int or not 0<len(raw)<1048576
                                or len(raw)!=declaration['bytes'] or len(raw)!=pins[0]['bytes']
                                or digest!=declaration.get('sha256') or blob!=pins[0].get('gitBlobSha1')
                                or '\x00' in raw.decode('utf-8',errors='strict')):
                            raise ValueError()
                        entry['chatTemplate']={**declaration,'repo':repository,'revision':metadata['sha'],'gitBlobSha1':blob}
                    except (AttributeError,KeyError,TypeError,ValueError,OSError):
                        raise ValueError('Invalid reviewed external chat template pin: '+repository) from None
                entry['bytes'] = sum(pin['bytes'] for pin in entry['files'])
                entry.update(familyId=row['familyId'], familyLabel=row['label'], originalRepository=row['repository'],
                             builtIn=True, nativeModelIds=[], libraryCategory=row['category'],
                             builtInDescription=row['description'], contextTokens=echo_context_tokens(original) if entry['category']=='text' else 8192, quantization=quant,
                             license=(original.get('cardData') or {}).get('license', 'Publisher terms'))
                if 'supportedContextTokens' in row or 'supportedContextTokens' in entry:
                    limits = [value['supportedContextTokens'] for value in (row, entry) if 'supportedContextTokens' in value]
                    if any(type(limit) is not int or not 0 < limit <= 16 * 1048576 for limit in limits):
                        raise ValueError('Invalid reviewed execution context limit')
                    entry['supportedContextTokens'] = min(limits)
                    entry['contextTokens'] = min(entry['contextTokens'], entry['supportedContextTokens'])
                entry['name'] = row['label'] + ' · ' + quant
                if entry['category']=='text':
                    entry['memoryMode']='echo'
                    defaults=generation_defaults(original)
                    if defaults:entry['generationDefaults']={**defaults,**entry.get('generationDefaults',{})}
                if entry['category'] == 'music':
                    entry.update(supportsTextChat=False, inputModalities=['text'], outputModalities=['audio'])
                if source.get('runtimeReason'):
                    entry['runtime'].update(adapter=None, reason=source['runtimeReason'])
                    if entry.get('haruRuntime'):
                        entry['runtime'].update(adapter='haru-duplex', reason='The isolated Haru duplex engine prepares automatically. Real audio frames must pass verification before live calls become available; actual speed depends on free GPU memory and offload.')
                elif source.get('textRuntime') == 'sensenova-loop-v1':
                    if (repository != 'sensenova/SenseNova-Loop-9B'
                            or metadata['sha'] != '329a65f701ba8c48b73c30d0cbaa6f0449733673'
                            or config.get('model_type') != 'sensenova_loop'
                            or entry['format'] != 'safetensors'):
                        raise ValueError('Unreviewed SenseNova Loop checkpoint')
                    entry.update(textRuntime='sensenova-loop-v1', publishedContextTokens=524288,
                                 contextTokens=32768, supportsTextChat=True,
                                 inputModalities=['image', 'text'], outputModalities=['text'])
                    entry['runtime'].update(adapter='transformers', reason='The app-owned publisher Loop/mHC implementation and isolated Transformers 5.18 runtime prepare automatically. Native and ECHO share the same weights. Hugging Face access approval is required. Ready requires real generation; model execution has not been verified.')
                elif entry['format'] == 'gguf' and entry['category'] == 'text':
                    engine = source.get('managedEngine', 'flint-cpu-v1')
                    if engine not in INKLING_ENGINES and engine not in ('flint-cpu-v1', 'lfm3-cpu-v1', 'velociq8-cpu-v1', 'prism-cpu-v1','raon-nano-cpu-v1'):
                        raise ValueError('Unreviewed requested-model runtime: ' + engine)
                    entry['managedEngine'] = engine
                    entry['runtime']['adapter'] = 'gguf'
                    entry['runtime']['reason'] = 'The pinned Windows runtime prepares automatically; actual generation is checked after installation. Vision and action-harness execution are unverified.'
                    if engine=='raon-nano-cpu-v1':
                        if repository!='KRAFTON/Raon-1-nano-gguf':raise ValueError('The Nano engine is only reviewed for the official Nano checkpoint')
                        entry.update(modelType='raon1_nano',runtimePreference='cpu')
                        entry['runtime']['reason']='The pinned KRAFTON Nano CPU runtime builds inside OpenCore with CMake and Visual Studio 2022 C++ Build Tools. Native and ECHO use this same architecture-compatible engine. Generation is verified after loading; MTP acceleration remains unverified.'
                    if engine in INKLING_ENGINES:
                        if (INKLING_GGUF.get(repository.lower()) != (engine, metadata['sha'])
                                or (original.get('config') or {}).get('model_type') != 'inkling2_loop'
                                or not source.get('visionInput')):
                            raise ValueError('Unreviewed Inkling 2 Mini GGUF package')
                        architecture = 'inkling2_loop' if engine == 'inkling-loop-cpu-v1' else 'inkling2'
                        entry.update(modelType=architecture, publishedContextTokens=1048576,
                                     supportsTextChat=True, runtimePreference='cpu',
                                     generationDefaults={'temperature': 1.0, 'top_p': 1.0, 'top_k': 0, 'min_p': 0.0})
                        setup = ('The pinned upstream llama.cpp CPU build uses CMake and Visual Studio 2022 C++ Build Tools.'
                                 if architecture == 'inkling2_loop' else
                                 'The pinned Unsloth llama.cpp runtime supports CPU, CUDA and Vulkan on Windows.')
                        entry['runtime']['reason'] = (setup + ' Both OpenCore modes share the weights and included vision projector. '
                                                     'Windows starts with up to 32,768 tokens depending on free memory. '
                                                     'Text and image probes run when the model first loads.')
                elif entry['runtime'].get('adapter') == 'transformers':
                    entry['runtime']['reason'] = 'The isolated Transformers text runtime prepares automatically; generation must pass before Ready. Vision and action-harness execution are unverified.'
                elif not entry['runtime'].get('reason'):
                    entry['runtime']['reason'] = 'This complete pinned package requires an integrated runtime for its architecture. A download is not a generation test.'
                if row.get('baseRepository'):
                    entry['baseRepository'] = row['baseRepository']
                    entry['packageKind'] = 'adapter'
                if row.get('baseRepositories'):
                    entry['baseRepositories'] = list(row['baseRepositories'])
                entry['catalogOrder'] = 0 if entry['runtime'].get('adapter') else 1
                if source.get('imageRuntime') == 'tessera-small-v1':
                    import hf_tessera
                    entry.update(imageRuntime=hf_tessera.RUNTIME, catalogOrder=0, contextTokens=0,
                                 inputModalities=['text'], outputModalities=['image'], supportsTextChat=False,
                                 componentBytes=hf_tessera.ENCODER['bytes'],
                                 imageDefaults={'width': 16, 'height': 16, 'steps': 16, 'guidance': 3})
                    if not hf_tessera.supports(entry):
                        raise ValueError('The Tessera package differs from the reviewed release')
                    entry['runtime'].update(adapter='tessera-small', reason='Local CPU pixel-art generator. Setup downloads the 95 MB Tessera checkpoint, 609 MB CLIP encoder package and the CPU runtime. Generates a transparent 16 × 16 PNG.')
                if source.get('imageRuntime')=='iris-sdcpp-v1':
                    from hf_sdcpp import REPOSITORY,REVISION
                    if repository!=REPOSITORY or metadata['sha']!=REVISION:raise ValueError('Sakura runtime package identity differs')
                    entry.update(category='image',imageRuntime='iris-sdcpp-v1',imageDefaults={'width':1024,'height':1024,'steps':30,'guidance':3},catalogOrder=0 if quant=='Q8_0' else 1)
                    entry['runtime'].update(adapter='sdcpp-iris',reason='The pinned Vulkan image engine and text encoder prepare automatically. Actual image generation is required before Ready.')
                if source.get('computerRuntime'):
                    reviewed = {'Hobbylm/hobbylm-1B-computer-use': 'hobbylm-v1',
                                'adriandj3/TernaryPilot-v2-Computer-Browser-Use-LoRA': 'ternarypilot-v2',
                                'llstar/deskpaw-cua-2b': 'deskpaw-v1',
                                'LilCC/GUI-JEPA': 'gui-jepa-v1',
                                'banyohavlusu23/minicpm-v-4.7-1b-computer-use': 'minicpm-cua-v1'}
                    if reviewed.get(repository) != source['computerRuntime']:
                        raise ValueError('Unreviewed computer-use runtime')
                    entry['computerRuntime'] = source['computerRuntime']
                    entry['category'] = 'computer-use'
                    entry['contextTokens'] = {'hobbylm-v1': 1024, 'ternarypilot-v2': 16384, 'gui-jepa-v1': 0, 'minicpm-cua-v1': 8192, 'deskpaw-v1': 0}[source['computerRuntime']]
                    entry.pop('memoryMode', None)
                    entry['runtime'].update(adapter='computer-use',reason='The pinned base components and isolated Windows prediction runtime prepare automatically. An actual model prediction is required before Ready.')
                    if source['computerRuntime'] == 'deskpaw-v1':
                        entry['runtime']['reason'] = 'The reviewed pointer head and isolated Windows CUDA runtime prepare automatically. A real screenshot-grounding prediction must pass before Ready. Executing the predicted click is a separate approved action.'
                    entry.pop('managedEngine', None)
                if entry['installable']:
                    validate_entry(entry)
                entries.append(entry)
                existing.add(entry['id'])
                known.add(identity)
    from phonon_catalog import apply_presets
    return apply_presets(entries, snapshots)
